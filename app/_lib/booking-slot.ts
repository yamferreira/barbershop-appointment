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
import { getBarbershopDayKey, getBarbershopDayRange } from "./timezone"

export type SlotCheck = { ok: true } | { ok: false; message: string }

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
      return "Esse horário está bloqueado. Escolha outro."
  }
}

/**
 * A checagem de integridade que `createBooking` e `rescheduleBooking`
 * compartilham: carrega o horário do dia e os agendamentos ativos do
 * barbeiro e chama `validateSlot`. Não confere grade, agrupamento nem
 * antecedência (são só de oferta), nem o bloqueio de dia inteiro, que segue
 * em `findBlockForBarber`.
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
}: {
  barberId: string
  start: Date
  durationMinutes: number
  /** O próprio agendamento, ao reagendar: ele não conflita consigo. */
  excludeBookingId?: string
  client?: Prisma.TransactionClient
  /** Já carregado por quem chama, para não ler duas vezes. */
  schedule?: PublicSchedule
}): Promise<SlotCheck> => {
  const config = schedule ?? (await getScheduleConfig())
  const dayKey = getBarbershopDayKey(start)
  const hours = getDayHours(config.weeklyHours, dayKey)

  // Minuto cheio: `toDayIntervals` lê o relógio em HH:mm, então 9:00:30
  // passaria como 9:00 e seria gravado com os 30 segundos.
  if (start.getUTCSeconds() !== 0 || start.getUTCMilliseconds() !== 0) {
    return { ok: false, message: messageFor("NOT_ON_5_MIN", hours) }
  }

  const day = getBarbershopDayRange(dayKey)
  const dayBookings = await client.booking.findMany({
    where: {
      barberId,
      date: { gte: day.start, lt: day.end },
      status: { not: "CANCELADO" },
      ...(excludeBookingId && { id: { not: excludeBookingId } }),
    },
    // A duração vem da coluna do próprio Booking, não do serviço: um
    // agendamento com vários serviços ocupa a soma deles.
    select: { date: true, durationMinutes: true },
  })

  const [slot] = toDayIntervals([{ date: start, durationMinutes }], dayKey)
  const result = validateSlot({
    hours,
    startMinute: slot.start,
    durationMinutes,
    bookings: toDayIntervals(dayBookings, dayKey),
    // Bloqueio de faixa dentro do dia chega na próxima branch.
    blocks: [],
  })

  return result.ok
    ? result
    : { ok: false, message: messageFor(result.reason, hours) }
}
