/**
 * Texto dos avisos de agendamento para os barbeiros (push). Puro: recebe o
 * agendamento já lido e o "agora", e devolve título, corpo, tag e endereço.
 *
 * O corpo leva só o necessário para o barbeiro reconhecer o horário: nome
 * (cortado), serviços (resumidos), dia e hora em São Paulo. Nunca telefone,
 * link privado ou qualquer outro dado do agendamento.
 */

import { bookingClientName, NO_CLIENT_NAME } from "./booking-display"
import { bookingHighlightUrl } from "./booking-highlight"
import type { PushPayload } from "./push-subscription"
import {
  formatInBarbershopTz,
  getBarbershopDayKey,
  getBarbershopDayRange,
} from "./timezone"

/**
 * Eventos que avisam. Não há remarcação pelo cliente no projeto (só o
 * barbeiro remarca, pelo admin), então não há aviso de remarcação.
 */
export type BookingPushEvent = "created" | "cancelled"

export const BOOKING_PUSH_TITLES: Record<BookingPushEvent, string> = {
  created: "Novo agendamento",
  cancelled: "Agendamento cancelado",
}

/** Nome mais longo que isto é cortado com "…". */
export const PUSH_NAME_MAX_LENGTH = 24
/** Serviços que passam disto viram "Primeiro +N". */
export const PUSH_SERVICES_MAX_LENGTH = 28

/** O que o aviso lê do agendamento. */
export interface BookingPushInput {
  id: string
  date: Date
  guestName: string | null
  user: { name: string | null; role?: string } | null
  /** Na ordem de exibição (`serviceDisplayOrder`). */
  services: { service: { name: string } }[]
}

/** Espaços e quebras viram um espaço só; corta com "…" se passar de `max`. */
export const truncateText = (text: string, max: number) => {
  const clean = text.replace(/\s+/g, " ").trim()
  if (clean.length <= max) return clean
  return `${clean.slice(0, max - 1).trimEnd()}…`
}

/**
 * "Corte + Barba" quando cabe; senão "Corte +2" (o primeiro, cortado se
 * preciso, e quantos sobram).
 */
export const summarizeServices = (names: string[]) => {
  const clean = names
    .map((name) => name.replace(/\s+/g, " ").trim())
    .filter(Boolean)
  if (clean.length === 0) return "Serviço"
  const joined = clean.join(" + ")
  if (joined.length <= PUSH_SERVICES_MAX_LENGTH) return joined
  if (clean.length === 1)
    return truncateText(clean[0], PUSH_SERVICES_MAX_LENGTH)
  const rest = ` +${clean.length - 1}`
  return `${truncateText(clean[0], PUSH_SERVICES_MAX_LENGTH - rest.length)}${rest}`
}

/**
 * "hoje", "amanhã" ou "sábado 26/12", sempre no calendário de São Paulo (não no
 * fuso do servidor). O foco é o horário de última hora saltar aos olhos.
 */
export const formatPushDay = (date: Date, now: Date) => {
  const dayKey = getBarbershopDayKey(date)
  const todayKey = getBarbershopDayKey(now)
  if (dayKey === todayKey) return "hoje"
  const tomorrowKey = getBarbershopDayKey(getBarbershopDayRange(todayKey).end)
  if (dayKey === tomorrowKey) return "amanhã"
  return formatInBarbershopTz(date, "EEE dd/MM")
}

/**
 * Painel do admin já aberto no dia do agendamento, com ele em destaque. Leva só
 * o id (nunca telefone nem o token do link), e a página exige login de barbeiro.
 */
export const bookingPushUrl = (
  booking: Pick<BookingPushInput, "id" | "date">,
) => bookingHighlightUrl(getBarbershopDayKey(booking.date), booking.id)

export const buildBookingPushPayload = (
  event: BookingPushEvent,
  booking: BookingPushInput,
  now: Date,
): PushPayload => {
  const name = truncateText(
    bookingClientName(booking) ?? NO_CLIENT_NAME,
    PUSH_NAME_MAX_LENGTH,
  )
  const services = summarizeServices(
    booking.services.map(({ service }) => service.name),
  )
  const when = `${formatPushDay(booking.date, now)} às ${formatInBarbershopTz(booking.date, "HH:mm")}`

  return {
    title: BOOKING_PUSH_TITLES[event],
    body: `${name} · ${services} · ${when}`,
    // Um aviso por agendamento: o cancelamento substitui o "novo" na
    // central de notificações em vez de empilhar.
    tag: `booking-${booking.id}`,
    url: bookingPushUrl(booking),
  }
}
