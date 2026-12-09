import { formatUtc } from "./ics"
import { isValidPhone, normalizePhone } from "./phone"
import { getBookingEnd } from "./schedule"
import { BARBERSHOP_TIME_ZONE, formatInBarbershopTz } from "./timezone"

/**
 * Textos e links para o cliente levar o agendamento para fora do site: aviso
 * no WhatsApp da barbearia e evento no Google Agenda. Puro: a tela de
 * confirmação (navegador) e a página do link (servidor) usam o mesmo.
 *
 * Nenhum destes links leva o token: são URLs de terceiros, e o que vai para
 * elas fica guardado lá.
 */

/** Dados de um agendamento que bastam para os textos daqui. */
export interface ShareableBooking {
  date: Date
  durationMinutes: number
  serviceNames: string
  barbershopName: string
  address: string
  clientName?: string | null
}

/**
 * Número de WhatsApp da barbearia, no formato do wa.me: 55 + DDD + número, só
 * dígitos. Sai dos telefones do cadastro (os mesmos que /barbershop mostra):
 * o primeiro celular válido; sem celular, o primeiro telefone válido. Sem
 * nenhum válido, `null`, e a tela esconde o botão. Nada de número no código.
 */
export const barbershopWhatsAppNumber = (
  phones: readonly string[] | null | undefined,
): string | null => {
  const valid = (phones ?? [])
    .map((phone) => normalizePhone(phone))
    .filter((digits) => isValidPhone(digits))
  const chosen = valid.find((digits) => digits.length === 11) ?? valid[0]
  return chosen ? `55${chosen}` : null
}

/** "segunda-feira, 01/03 às 10:00", no horário de São Paulo. */
export const formatBookingWhen = (date: Date) =>
  `${formatInBarbershopTz(date, "EEEE, dd/MM")} às ${formatInBarbershopTz(date, "HH:mm")}`

/** Mensagem pronta para avisar a barbearia: nome, serviços, data e horário. */
export const whatsAppBookingMessage = (booking: ShareableBooking) =>
  [
    `Olá! Acabei de agendar pelo site da ${booking.barbershopName}.`,
    ...(booking.clientName?.trim()
      ? [`Nome: ${booking.clientName.trim()}`]
      : []),
    `Serviços: ${booking.serviceNames}`,
    `Data: ${formatBookingWhen(booking.date)}`,
  ].join("\n")

export const whatsAppBookingUrl = (
  whatsAppNumber: string,
  booking: ShareableBooking,
) =>
  `https://wa.me/${whatsAppNumber}?text=${encodeURIComponent(whatsAppBookingMessage(booking))}`

/** Título do evento de agenda: "Nobre Barbearia — Corte + Barba". */
export const bookingEventTitle = (booking: ShareableBooking) =>
  `${booking.barbershopName} — ${booking.serviceNames}`

/** Texto do evento. Sem link e sem telefone: fica no serviço de agenda. */
export const BOOKING_EVENT_DESCRIPTION =
  "Agendamento feito pelo site. Para ver ou cancelar, use o link que você guardou ao agendar."

/**
 * Link "Adicionar ao Google Agenda" no formato de modelo (sem API). Datas em
 * UTC, como o Google espera com o sufixo Z; `ctz` só escolhe o fuso em que a
 * tela do Google mostra o evento.
 */
export const googleCalendarUrl = (booking: ShareableBooking) => {
  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: bookingEventTitle(booking),
    dates: `${formatUtc(booking.date)}/${formatUtc(getBookingEnd(booking.date, booking.durationMinutes))}`,
    details: BOOKING_EVENT_DESCRIPTION,
    location: booking.address,
    ctz: BARBERSHOP_TIME_ZONE,
  })
  return `https://calendar.google.com/calendar/render?${params.toString()}`
}
