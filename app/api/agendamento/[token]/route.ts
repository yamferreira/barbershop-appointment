import { findBookingByToken } from "@/app/_lib/booking-access"
import {
  BOOKING_EVENT_DESCRIPTION,
  bookingEventTitle,
} from "@/app/_lib/booking-share"
import { buildCalendar } from "@/app/_lib/ics"
import { getBookingEnd } from "@/app/_lib/schedule"

/**
 * GET /api/agendamento/<token>.ics — o agendamento do link privado como um
 * evento para importar na agenda do celular.
 *
 * Mesma validação da página /agendamento/[token]: token malformado,
 * inexistente ou fora da janela do link dão o MESMO 404. `no-store`, sem
 * Referer e fora de buscador, como o feed do barbeiro.
 *
 * O evento não leva o link nem o telefone: o arquivo vai parar no serviço de
 * agenda do cliente (Google, iCloud), fora daqui.
 */

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

/** Lembrete do evento, em minutos antes do horário. */
const ALARM_MINUTES_BEFORE = 60

const notFound = () =>
  new Response("Not found", {
    status: 404,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Robots-Tag": "noindex, nofollow",
    },
  })

export const GET = async (
  _request: Request,
  { params }: { params: Promise<{ token: string }> },
) => {
  const { token: segment } = await params

  // O segmento chega como "<token>.ics". Qualquer outra forma é 404 sem nem
  // consultar o banco.
  const match = /^(.+)\.ics$/.exec(segment)
  const booking = match ? await findBookingByToken(match[1]) : null
  if (!booking) return notFound()

  const shareable = {
    date: booking.date,
    durationMinutes: booking.durationMinutes,
    serviceNames: booking.serviceNames,
    barbershopName: booking.barbershopName,
    address: booking.address,
  }
  const body = buildCalendar({
    prodId: "-//Nobre Barbearia//Agendamento//PT-BR",
    events: [
      {
        uid: `${booking.id}@nobre-barbearia`,
        start: booking.date,
        end: getBookingEnd(booking.date, booking.durationMinutes),
        updatedAt: booking.updatedAt,
        summary: bookingEventTitle(shareable),
        description: BOOKING_EVENT_DESCRIPTION,
        location: booking.address || undefined,
        status: booking.status === "CANCELADO" ? "CANCELLED" : "CONFIRMED",
        alarmMinutesBefore: ALARM_MINUTES_BEFORE,
      },
    ],
  })

  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Disposition": 'inline; filename="agendamento.ics"',
      "Referrer-Policy": "no-referrer",
      "X-Robots-Tag": "noindex, nofollow",
    },
  })
}
