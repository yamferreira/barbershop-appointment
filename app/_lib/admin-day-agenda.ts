import { toDayIntervals } from "./schedule-engine"

/**
 * A agenda de um dia no admin, agrupada por status, na ordem do desenho
 * original (README): Confirmado → Concluído → Cancelado. Todos os status
 * aparecem; nenhum agendamento do dia fica de fora.
 *
 * - Confirmados: pela hora, com os bloqueios de horário (almoço) entre eles,
 *   como o cliente vê a agenda.
 * - Concluídos e cancelados: pela hora, cada um no seu grupo.
 */

type AgendaBooking = {
  status: "CONFIRMADO" | "CONCLUIDO" | "CANCELADO"
  date: Date
  durationMinutes: number
}

type AgendaBlock = { start: number; end: number }

export type AgendaEntry<B, K> =
  | { kind: "booking"; booking: B }
  | { kind: "block"; block: K }

export interface DayAgenda<B, K> {
  /** Confirmados e bloqueios de horário, pela hora. */
  confirmed: AgendaEntry<B, K>[]
  completed: B[]
  cancelled: B[]
}

export const groupDayAgenda = <B extends AgendaBooking, K extends AgendaBlock>(
  bookings: readonly B[],
  blocks: readonly K[],
  dayKey: string,
): DayAgenda<B, K> => {
  const byTime = (a: B, b: B) => a.date.getTime() - b.date.getTime()
  const startOf = (booking: B) => toDayIntervals([booking], dayKey)[0].start
  const confirmed: AgendaEntry<B, K>[] = [
    ...bookings
      .filter((booking) => booking.status === "CONFIRMADO")
      .map((booking) => ({ kind: "booking" as const, booking })),
    ...blocks.map((block) => ({ kind: "block" as const, block })),
  ].sort(
    (a, b) =>
      (a.kind === "block" ? a.block.start : startOf(a.booking)) -
      (b.kind === "block" ? b.block.start : startOf(b.booking)),
  )
  return {
    confirmed,
    completed: bookings.filter((b) => b.status === "CONCLUIDO").sort(byTime),
    cancelled: bookings.filter((b) => b.status === "CANCELADO").sort(byTime),
  }
}
