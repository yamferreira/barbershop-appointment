"use server"

import { auth } from "../_lib/auth-config"
import { serviceDisplayOrder } from "../_lib/booking-display"
import { isBookingAccessToken, MAX_GUEST_TOKENS } from "../_lib/booking-link"
import { db } from "../_lib/prisma"

/**
 * Agendamentos que o APARELHO lembra (tokens do armazenamento local), para o
 * card "Seus agendamentos" da home, com ou sem login.
 *
 * Action pública: recebe só tokens, que já são a credencial de cada
 * agendamento. Por isso:
 * - no máximo `MAX_GUEST_TOKENS` por chamada; lista maior, ou que não seja
 *   lista, é recusada inteira (`null`);
 * - token fora do formato é ignorado, sem consulta;
 * - só volta o que é FUTURO e CONFIRMADO, com o mínimo para o card: serviços,
 *   horário, duração, status, barbeiro e o próprio token pedido. Nada de
 *   telefone, nome ou id;
 * - com login, os agendamentos que já são da conta ficam de fora: o card da
 *   conta já os mostra, e o mesmo agendamento não aparece duas vezes.
 *
 * O aparelho esquece os tokens que não voltarem (inexistentes, cancelados,
 * passados ou já da conta).
 */

export interface GuestBookingSummary {
  token: string
  date: Date
  durationMinutes: number
  status: "CONFIRMADO"
  serviceNames: string
  barberName: string
}

export const getGuestBookings = async (
  tokens: unknown,
): Promise<GuestBookingSummary[] | null> => {
  if (!Array.isArray(tokens) || tokens.length > MAX_GUEST_TOKENS) return null
  const valid = [...new Set(tokens.filter(isBookingAccessToken))]
  if (valid.length === 0) return []

  const session = await auth()
  const userId = session?.user?.id

  const bookings = await db.booking.findMany({
    where: {
      accessToken: { in: valid },
      status: "CONFIRMADO",
      date: { gt: new Date() },
      // `userId` nulo não casa com `not`: sem esta alternativa, os
      // agendamentos de visitante sumiriam da lista de quem tem login.
      ...(userId && { OR: [{ userId: null }, { userId: { not: userId } }] }),
    },
    select: {
      accessToken: true,
      date: true,
      durationMinutes: true,
      barber: { select: { name: true } },
      services: {
        select: { service: { select: { name: true } } },
        ...serviceDisplayOrder,
      },
    },
    orderBy: { date: "asc" },
  })

  return bookings.flatMap((booking) =>
    booking.accessToken
      ? [
          {
            token: booking.accessToken,
            date: booking.date,
            durationMinutes: booking.durationMinutes,
            status: "CONFIRMADO" as const,
            serviceNames: booking.services
              .map(({ service }) => service.name)
              .join(" + "),
            barberName: booking.barber.name,
          },
        ]
      : [],
  )
}
