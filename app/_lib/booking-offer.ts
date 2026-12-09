import { dateOnlyToDayKey } from "./date-only"
import { type OccupancyWindow, occupancyForDay } from "./occupancy"
import {
  getNotBeforeMinute,
  getOfferedStarts,
  minutesToTime,
  type PublicSchedule,
  toDayIntervals,
} from "./schedule-engine"
import { resolveDayHours } from "./special-hours"
import { getBlockedIntervals } from "./time-blocks"

/** Dia bloqueado, como `getBlockedDates` entrega: sem o motivo. */
export interface DayBlock {
  date: Date
  barberId: string | null
}

export interface BarberOption {
  id: string
  name: string
}

export interface BarberSlots {
  barber: BarberOption
  /** Não atende no dia: dia bloqueado ou fechado (especial ou semana). */
  isBlocked: boolean
  times: string[]
}

export type DayOffer =
  /** Ainda sem os dados desse dia: mostrar "carregando", nunca "tudo livre". */
  { status: "loading" } | { status: "ready"; slots: BarberSlots[] }

/** Bloqueio sem barbeiro vale para a barbearia; com barbeiro, só para ele. */
export const isDayBlockedFor = (
  blockedDates: readonly DayBlock[],
  dayKey: string,
  barberId: string,
) =>
  blockedDates.some(
    (blocked) =>
      dateOnlyToDayKey(blocked.date) === dayKey &&
      (blocked.barberId === null || blocked.barberId === barberId),
  )

/**
 * O horário do dia para o barbeiro, pela prioridade única de
 * `resolveDayHours`: dia bloqueado > horário especial > horário da semana.
 */
export const getBarberDayHours = ({
  schedule,
  blockedDates,
  dayKey,
  barberId,
}: {
  schedule: Pick<PublicSchedule, "weeklyHours" | "specialHours">
  blockedDates: readonly DayBlock[]
  dayKey: string
  barberId: string
}) =>
  resolveDayHours({
    weeklyHours: schedule.weeklyHours,
    specialHours: schedule.specialHours,
    dayKey,
    barberId,
    dayBlocked: isDayBlockedFor(blockedDates, dayKey, barberId),
  })

/**
 * Se o calendário do cliente risca o dia: já passou, ou nenhum barbeiro
 * atende nele (bloqueado, fechado por horário especial ou pela semana). Um
 * horário especial aberto acende um dia em que a semana não abre; um fechado
 * apaga. Se só um barbeiro não atende, o dia continua e a seção dele avisa.
 */
export const isDayUnavailable = ({
  schedule,
  blockedDates,
  barbers,
  dayKey,
  todayKey,
}: {
  schedule: Pick<PublicSchedule, "weeklyHours" | "specialHours">
  blockedDates: readonly DayBlock[]
  barbers: readonly BarberOption[]
  dayKey: string
  todayKey: string
}) =>
  dayKey < todayKey ||
  barbers.every(
    (barber) =>
      !getBarberDayHours({
        schedule,
        blockedDates,
        dayKey,
        barberId: barber.id,
      }).hours.isOpen,
  )

/**
 * Horários de cada barbeiro no dia, pelo motor (`getOfferedStarts`): cabem no
 * horário do dia dele (`getBarberDayHours`, com o horário especial), não colidem com agendamento ativo DELE nem com bloqueio de
 * horário dele ou da barbearia, e seguem grade, agrupamento e antecedência.
 * A agenda de cada barbeiro é independente.
 *
 * Só monta a oferta com os dados DESTE dia: se a ocupação carregada não cobre
 * o dia (outro mês, ou o pedido ainda em voo) ou os dias bloqueados ainda não
 * chegaram, devolve `loading`. Era daí que vinha o "pisca": a lista era
 * montada com a ocupação de outro dia, todos os horários apareciam livres e
 * depois sumiam.
 *
 * Isso é só a oferta: quem decide é o servidor, em `createBooking`.
 */
export const computeDayOffer = ({
  dayKey,
  occupancy,
  blockedDates,
  barbers,
  schedule,
  durationMinutes,
  shortestServiceMinutes,
  now,
}: {
  dayKey: string
  occupancy: OccupancyWindow | null
  blockedDates: readonly DayBlock[] | null
  barbers: readonly BarberOption[]
  schedule: PublicSchedule
  durationMinutes: number
  shortestServiceMinutes: number
  now: Date
}): DayOffer => {
  const dayBookings = occupancyForDay(occupancy, dayKey)
  if (dayBookings === null || blockedDates === null) {
    return { status: "loading" }
  }
  if (durationMinutes === 0) return { status: "ready", slots: [] }

  const notBeforeMinute = getNotBeforeMinute(
    now,
    dayKey,
    schedule.settings.minNoticeMinutes,
  )

  return {
    status: "ready",
    slots: barbers.map((barber) => {
      // Horário do dia DESTE barbeiro: um horário especial pode ser só dele.
      // Dia bloqueado ou fechado para ele: "não atende nesse dia".
      const { hours } = getBarberDayHours({
        schedule,
        blockedDates,
        dayKey,
        barberId: barber.id,
      })
      const isBlocked = !hours.isOpen
      const times = isBlocked
        ? []
        : getOfferedStarts({
            hours,
            settings: schedule.settings,
            durationMinutes,
            shortestServiceMinutes,
            bookings: toDayIntervals(
              dayBookings.filter((booking) => booking.barberId === barber.id),
              dayKey,
            ),
            // A mesma função que o servidor usa ao recusar.
            blocks: getBlockedIntervals(schedule.timeBlocks, dayKey, barber.id),
            notBeforeMinute,
          }).map(minutesToTime)
      return { barber, isBlocked, times }
    }),
  }
}

/**
 * Envolve uma ação assíncrona para que só uma execução aconteça por vez:
 * chamadas enquanto a anterior não terminou (clique duplo, Enter repetido,
 * toque duplo) são ignoradas e devolvem `undefined`. A trava é síncrona, então
 * vale mesmo antes de a tela re-renderizar com o botão desabilitado.
 */
export const singleFlight = <Args extends unknown[], R>(
  action: (...args: Args) => Promise<R>,
) => {
  let running = false
  const run = async (...args: Args): Promise<R | undefined> => {
    if (running) return undefined
    running = true
    try {
      return await action(...args)
    } finally {
      running = false
    }
  }
  return Object.assign(run, { isRunning: () => running })
}
