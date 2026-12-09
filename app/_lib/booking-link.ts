/**
 * Link privado do agendamento (`Booking.accessToken`): formato, endereços e as
 * regras de quando ele mostra e cancela. Sem banco e sem `crypto` aqui de
 * propósito: o navegador usa as mesmas regras (formato do token guardado no
 * aparelho, botão de cancelar), e o servidor as aplica de verdade.
 *
 * O token é uma credencial: quem tem o link vê e cancela o agendamento. Ele só
 * aparece na URL do próprio link, na resposta do `createBooking` para quem
 * criou e no armazenamento local do aparelho que agendou. Nunca em log,
 * mensagem de erro, URL de terceiro (Google Agenda, WhatsApp) nem no texto do
 * evento de calendário, que fica guardado no serviço de agenda do cliente.
 */

/** Bytes aleatórios do token. 32 bytes em base64url dão 43 caracteres. */
export const BOOKING_TOKEN_BYTES = 32

/** base64url sem preenchimento, exatamente o que `generateBookingAccessToken` gera. */
export const BOOKING_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/

export const isBookingAccessToken = (value: unknown): value is string =>
  typeof value === "string" && BOOKING_TOKEN_PATTERN.test(value)

export const bookingLinkPath = (token: string) => `/agendamento/${token}`

export const bookingIcsPath = (token: string) => `/api/agendamento/${token}.ics`

/** Quantos agendamentos o aparelho lembra (e o servidor aceita de uma vez). */
export const MAX_GUEST_TOKENS = 10

/**
 * Antecedência mínima, em minutos, para o cliente cancelar pelo link. Zero por
 * enquanto: pode cancelar até o horário começar.
 */
export const CANCEL_MIN_NOTICE_MINUTES = 0

/**
 * Por quantos dias depois do horário o link continua abrindo. Depois disso ele
 * dá o mesmo 404 de um token que não existe: um link antigo que vazou não
 * serve para nada.
 */
export const LINK_VISIBLE_DAYS_AFTER = 30

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE

type BookingStatusValue = "CONFIRMADO" | "CONCLUIDO" | "CANCELADO"

/** O link ainda abre: até `LINK_VISIBLE_DAYS_AFTER` dias depois do fim. */
export const isBookingLinkVisible = (
  booking: { date: Date; durationMinutes: number },
  now: Date,
) =>
  booking.date.getTime() + booking.durationMinutes * MINUTE >
  now.getTime() - LINK_VISIBLE_DAYS_AFTER * DAY

/** Horário ainda à frente da antecedência mínima de cancelamento. */
export const isBeforeCancelDeadline = (date: Date, now: Date) =>
  date.getTime() - CANCEL_MIN_NOTICE_MINUTES * MINUTE > now.getTime()

/** Confirmado e no futuro: o único caso em que o cliente cancela. */
export const canCancelBooking = (
  booking: { status: BookingStatusValue; date: Date },
  now: Date,
) =>
  booking.status === "CONFIRMADO" && isBeforeCancelDeadline(booking.date, now)

/**
 * Telefone para mostrar na página do link: só os 4 últimos dígitos, o
 * suficiente para o cliente reconhecer o número sem expô-lo a quem tiver o
 * link.
 */
export const maskPhoneTail = (digits: string | null | undefined) => {
  const clean = (digits ?? "").replace(/\D/g, "")
  if (clean.length < 4) return null
  return `••••-${clean.slice(-4)}`
}
