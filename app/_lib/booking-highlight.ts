/**
 * Destaque de um agendamento na agenda do dia do admin (vindo do toque no
 * aviso push): `/admin/agendamentos?data=<dia>&destaque=<id>`.
 *
 * Puro, sem banco. O id só é aceito no formato dos ids de agendamento (UUID) e
 * só serve para achar o agendamento entre os que o dia já carregou: nunca vira
 * consulta própria nem texto na página.
 */

import { isDayKey } from "./timezone"

export const HIGHLIGHT_PARAM = "destaque"

/** Formato dos ids de agendamento (`@default(uuid())`). */
const BOOKING_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const isBookingId = (value: unknown): value is string =>
  typeof value === "string" && BOOKING_ID_PATTERN.test(value)

/** O `?destaque=` da URL, se tiver o formato de id; senão, nada. */
export const parseHighlightParam = (
  value: string | string[] | undefined,
): string | undefined => (isBookingId(value) ? value : undefined)

/** Endereço do toque no aviso: o dia do agendamento, com ele em destaque. */
export const bookingHighlightUrl = (dayKey: string, bookingId: string) => {
  const params = new URLSearchParams()
  if (isDayKey(dayKey)) params.set("data", dayKey)
  if (isBookingId(bookingId)) params.set(HIGHLIGHT_PARAM, bookingId)
  const query = params.toString()
  return `/admin/agendamentos${query ? `?${query}` : ""}`
}

export type AgendaSection = "confirmed" | "completed" | "cancelled"

interface SectionedAgenda {
  confirmed: ({ kind: "booking"; booking: { id: string } } | { kind: string })[]
  completed: { id: string }[]
  cancelled: { id: string }[]
}

/** Em que grupo da agenda do dia o agendamento está; `null` se não está. */
export const findAgendaSection = (
  agenda: SectionedAgenda,
  bookingId: string,
): AgendaSection | null => {
  if (
    agenda.confirmed.some(
      (entry) =>
        entry.kind === "booking" &&
        "booking" in entry &&
        entry.booking.id === bookingId,
    )
  ) {
    return "confirmed"
  }
  if (agenda.completed.some((booking) => booking.id === bookingId)) {
    return "completed"
  }
  if (agenda.cancelled.some((booking) => booking.id === bookingId)) {
    return "cancelled"
  }
  return null
}

export type HighlightState =
  | { kind: "none" }
  | { kind: "found"; bookingId: string; section: AgendaSection }
  | { kind: "missing" }

/**
 * O que a tela do dia faz com o `?destaque=`: nada (sem parâmetro ou com um
 * inválido), destacar (achou no dia, em qualquer status) ou avisar que não
 * achou (remarcado para outro dia, ou removido).
 */
export const resolveHighlight = (
  agenda: SectionedAgenda,
  rawParam: string | string[] | undefined,
): HighlightState => {
  const bookingId = parseHighlightParam(rawParam)
  if (!bookingId) return { kind: "none" }
  const section = findAgendaSection(agenda, bookingId)
  return section ? { kind: "found", bookingId, section } : { kind: "missing" }
}

/** Id do elemento do agendamento na agenda (alvo da rolagem e do brilho). */
export const bookingElementId = (bookingId: string) =>
  `agendamento-${bookingId}`
