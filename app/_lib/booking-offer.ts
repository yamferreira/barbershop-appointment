import { dateOnlyToDayKey } from "./date-only"
import { type OccupancyWindow, occupancyForDay } from "./occupancy"
import {
  getDayHours,
  getNotBeforeMinute,
  getOfferedStarts,
  minutesToTime,
  type PublicSchedule,
  toDayIntervals,
} from "./schedule-engine"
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
 * Horários de cada barbeiro no dia, pelo motor (`getOfferedStarts`): cabem no
 * expediente, não colidem com agendamento ativo DELE nem com bloqueio de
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

  const hours = getDayHours(schedule.weeklyHours, dayKey)
  const notBeforeMinute = getNotBeforeMinute(
    now,
    dayKey,
    schedule.settings.minNoticeMinutes,
  )

  return {
    status: "ready",
    slots: barbers.map((barber) => {
      const isBlocked = isDayBlockedFor(blockedDates, dayKey, barber.id)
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
