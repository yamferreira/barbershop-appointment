import "server-only"

import type { Prisma } from "../generated/prisma"
import { db } from "./prisma"
import { getScheduleConfig } from "./schedule-config"
import {
  type DayHours,
  minutesToTime,
  type PublicSchedule,
  type SlotViolation,
  toDayIntervals,
  validateSlot,
} from "./schedule-engine"
import { resolveDayHours } from "./special-hours"
import { findDaySpecialHours } from "./special-hours-store"
import { findDayTimeBlocks } from "./time-block-store"
import { type CollidingTimeBlock, intervalsOverlap } from "./time-blocks"
import { getBarbershopDayKey, getBarbershopDayRange } from "./timezone"

export type { CollidingTimeBlock }

export type SlotCheck =
  | { ok: true }
  /**
   * Só o bloqueio de horário atrapalha. O cliente recebe `message`, sem o
   * nome; o reagendamento do admin usa `timeBlocks` para pedir confirmação.
   */
  | {
      ok: false
      reason: "TIME_BLOCK"
      message: string
      timeBlocks: CollidingTimeBlock[]
    }
  | { ok: false; reason: "OTHER"; message: string }

/**
 * Horário que deixou de estar livre dentro da transação: aborta e desfaz,
 * e quem chamou devolve a mensagem ao cliente.
 */
export class SlotUnavailable extends Error {}

/** Ver `barber-day-lock.ts`: a trava fica lá para os scripts também a usarem. */
export { lockBarberDay } from "./barber-day-lock"

const messageFor = (reason: SlotViolation, hours: DayHours) => {
  switch (reason) {
    case "DAY_CLOSED":
      return "A barbearia não abre nesse dia. Escolha outra data."
    case "INVALID_DURATION":
      return "Duração do agendamento inválida."
    case "NOT_ON_5_MIN":
      return "O horário precisa cair em múltiplo de 5 minutos (9:00, 9:05, 9:10...)."
    case "BEFORE_OPENING":
      return `Nesse dia a barbearia abre às ${minutesToTime(hours.openMinute)}. Escolha outro horário.`
    case "AFTER_CLOSING":
      return `Esse horário ultrapassa o fechamento (${minutesToTime(hours.closeMinute)}). Escolha outro.`
    case "OVERLAPS_BOOKING":
      return "Esse horário conflita com outro agendamento. Escolha outro."
    case "OVERLAPS_BLOCK":
      // Sem o nome do bloqueio: é texto livre do barbeiro.
      return "Esse horário cai num intervalo sem atendimento. Escolha outro horário."
  }
}

/**
 * A checagem de integridade que `createBooking` e `rescheduleBooking`
 * compartilham: carrega os agendamentos ativos, os bloqueios de horário e o
 * horário especial do barbeiro no dia, resolve o horário do dia
 * (`resolveDayHours`: especial > semana) e chama `validateSlot`. Não confere
 * grade, agrupamento nem antecedência (são só de oferta), nem o bloqueio de
 * dia inteiro, que vem antes de tudo e segue em `findBlockForBarber`, nas
 * duas actions, antes desta checagem.
 *
 * Bloqueio de horário é regra de intervalo: com almoço 12:00–13:00, 11:30 de
 * 30 min passa (termina 12:00, encostar não é sobrepor) e 11:45 não. Para o
 * cliente, recusa sempre. O admin pode passar `allowTimeBlocks` depois de
 * confirmar o aviso; agendamento, expediente e o resto continuam valendo.
 *
 * `client` existe para a checagem rodar dentro de uma transação, com o mesmo
 * client que vai gravar.
 *
 * Server-only, fora de "use server": não é endpoint.
 */
export const checkBookableSlot = async ({
  barberId,
  start,
  durationMinutes,
  excludeBookingId,
  client = db,
  schedule,
  allowTimeBlocks = false,
}: {
  barberId: string
  start: Date
  durationMinutes: number
  /** O próprio agendamento, ao reagendar: ele não conflita consigo. */
  excludeBookingId?: string
  client?: Prisma.TransactionClient
  /** Já carregado por quem chama, para não ler duas vezes. */
  schedule?: PublicSchedule
  /** Só o admin, depois de confirmar: grava por cima do bloqueio de horário. */
  allowTimeBlocks?: boolean
}): Promise<SlotCheck> => {
  const config = schedule ?? (await getScheduleConfig())
  const dayKey = getBarbershopDayKey(start)

  // Minuto cheio: `toDayIntervals` lê o relógio em HH:mm, então 9:00:30
  // passaria como 9:00 e seria gravado com os 30 segundos.
  if (start.getUTCSeconds() !== 0 || start.getUTCMilliseconds() !== 0) {
    return {
      ok: false,
      reason: "OTHER",
      message: messageFor(
        "NOT_ON_5_MIN",
        resolveDayHours({
          weeklyHours: config.weeklyHours,
          specialHours: config.specialHours,
          dayKey,
          barberId,
        }).hours,
      ),
    }
  }

  const day = getBarbershopDayRange(dayKey)
  // Os três com o mesmo `client`: dentro da transação, depois da trava, a
  // leitura já vê o que foi gravado antes dela. O horário especial é lido
  // aqui, e não tirado de `config`, pelo mesmo motivo.
  const [dayBookings, dayTimeBlocks, daySpecialHours] = await Promise.all([
    client.booking.findMany({
      where: {
        barberId,
        date: { gte: day.start, lt: day.end },
        status: { not: "CANCELADO" },
        ...(excludeBookingId && { id: { not: excludeBookingId } }),
      },
      // A duração vem da coluna do próprio Booking, não do serviço: um
      // agendamento com vários serviços ocupa a soma deles.
      select: { date: true, durationMinutes: true },
    }),
    findDayTimeBlocks({ dayKey, barberId, client }),
    findDaySpecialHours({ dayKey, barberId, client }),
  ])

  // Mesma prioridade da tela do cliente. O bloqueio de dia inteiro já foi
  // conferido por quem chama (`findBlockForBarber`), antes daqui.
  const { hours } = resolveDayHours({
    weeklyHours: config.weeklyHours,
    specialHours: daySpecialHours,
    dayKey,
    barberId,
  })

  const [slot] = toDayIntervals([{ date: start, durationMinutes }], dayKey)
  // `validateSlot` olha agendamentos antes de bloqueios: horário que bate em
  // outro cliente é recusado mesmo para o admin, com ou sem confirmação.
  const result = validateSlot({
    hours,
    startMinute: slot.start,
    durationMinutes,
    bookings: toDayIntervals(dayBookings, dayKey),
    blocks: allowTimeBlocks ? [] : dayTimeBlocks,
  })

  if (result.ok) return result

  const message = messageFor(result.reason, hours)
  if (result.reason !== "OVERLAPS_BLOCK") {
    return { ok: false, reason: "OTHER", message }
  }
  return {
    ok: false,
    reason: "TIME_BLOCK",
    message,
    timeBlocks: dayTimeBlocks
      .filter((block) => intervalsOverlap(slot, block))
      .map((block) => ({
        name: block.name,
        start: minutesToTime(block.start),
        end: minutesToTime(block.end),
      })),
  }
}
