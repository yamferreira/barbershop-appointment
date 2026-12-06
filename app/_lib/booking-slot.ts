import "server-only"

import type { Prisma } from "../generated/prisma"
import { db } from "./prisma"
import { getScheduleConfig } from "./schedule-config"
import {
  type DayHours,
  getDayHours,
  minutesToTime,
  type PublicSchedule,
  type SlotViolation,
  toDayIntervals,
  validateSlot,
} from "./schedule-engine"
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

/**
 * Serializa as gravações na agenda de um barbeiro num dia.
 *
 * Sem isto, dois pedidos simultâneos com inícios diferentes que se sobrepõem
 * (9:00 e 9:15, por exemplo) passariam os dois pela checagem de sobreposição
 * antes de qualquer um gravar: o índice único parcial só pega o mesmo início
 * exato. Com a trava, o segundo espera o primeiro commitar e, ao refazer a
 * checagem, já vê o agendamento dele.
 *
 * `pg_advisory_xact_lock` é por transação (solta no COMMIT/ROLLBACK), então
 * funciona atrás do PgBouncer em transaction mode; a de sessão não. A chave
 * de um argumento (bigint) fica num espaço separado das de dois inteiros que
 * `createBooking` usa para telefone e conta.
 *
 * Precisa rodar dentro de uma transação interativa, com o `tx` dela.
 */
export const lockBarberDay = async (
  tx: Prisma.TransactionClient,
  barberId: string,
  start: Date,
) => {
  const lockKey = `${barberId}:${getBarbershopDayKey(start)}`
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}::text))`
}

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
 * compartilham: carrega o horário do dia, os agendamentos ativos e os
 * bloqueios de horário do barbeiro e chama `validateSlot`. Não confere grade,
 * agrupamento nem antecedência (são só de oferta), nem o bloqueio de dia
 * inteiro, que segue em `findBlockForBarber`.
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
  const hours = getDayHours(config.weeklyHours, dayKey)

  // Minuto cheio: `toDayIntervals` lê o relógio em HH:mm, então 9:00:30
  // passaria como 9:00 e seria gravado com os 30 segundos.
  if (start.getUTCSeconds() !== 0 || start.getUTCMilliseconds() !== 0) {
    return {
      ok: false,
      reason: "OTHER",
      message: messageFor("NOT_ON_5_MIN", hours),
    }
  }

  const day = getBarbershopDayRange(dayKey)
  // Os dois com o mesmo `client`: dentro da transação, depois da trava, a
  // leitura já vê o que foi gravado antes dela.
  const [dayBookings, dayTimeBlocks] = await Promise.all([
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
  ])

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
