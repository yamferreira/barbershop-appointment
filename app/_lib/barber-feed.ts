import { addMinutes } from "date-fns"
import {
  bookingClientName,
  formatServiceNames,
  NO_CLIENT_NAME,
} from "./booking-display"
import type { IcsEvent } from "./ics"
import { formatOptionalPhone } from "./phone"

/** O que o feed do barbeiro lê de cada agendamento. */
export interface BarberFeedBooking {
  id: string
  date: Date
  durationMinutes: number
  updatedAt: Date
  guestName: string | null
  /** Nome histórico: telefone do agendamento, ou nulo. */
  guestPhone: string | null
  user: { name: string | null; role?: string } | null
  services: { service: { name: string } }[]
}

/**
 * Um agendamento como evento do feed .ics do barbeiro
 * (`/api/calendar/<token>.ics`).
 *
 * Sem telefone, o evento sai sem descrição: nada de "Sem telefone", "null" ou
 * traço no lugar.
 */
export const barberFeedEvent = (booking: BarberFeedBooking): IcsEvent => {
  const client = bookingClientName(booking) ?? NO_CLIENT_NAME
  const phone = formatOptionalPhone(booking.guestPhone)
  return {
    // UID estável: o mesmo agendamento é sempre o mesmo evento, então
    // reagendar move o evento em vez de duplicar.
    uid: booking.id,
    start: booking.date,
    end: addMinutes(booking.date, booking.durationMinutes),
    updatedAt: booking.updatedAt,
    summary: `${formatServiceNames(booking.services)} · ${client}`,
    ...(phone && { description: `Telefone: ${phone}` }),
  }
}
