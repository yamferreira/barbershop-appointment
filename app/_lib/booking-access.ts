import "server-only"

import { auth } from "./auth-config"
import {
  canCancelBooking,
  isBookingAccessToken,
  isBookingLinkVisible,
  maskPhoneTail,
} from "./booking-link"
import { barbershopWhatsAppNumber } from "./booking-share"
import { calculateBookingTotals } from "./booking-totals"
import { bookingClientName, serviceDisplayOrder } from "./booking-display"
import { db } from "./prisma"

/**
 * Leitura de um agendamento pelo link privado, para a página
 * /agendamento/[token] e o .ics dele.
 *
 * Server-only e fora de "use server": não vira endpoint. A página e a rota
 * chamam, e cada uma decide o que mostrar.
 *
 * `null` para TODO caso que não deve abrir — token malformado, inexistente ou
 * agendamento fora da janela do link — e quem chama responde o mesmo 404 para
 * todos, sem dizer qual foi.
 */

export type BookingLinkOwnership = "none" | "mine" | "other"

export interface BookingLinkData {
  id: string
  status: "CONFIRMADO" | "CONCLUIDO" | "CANCELADO"
  date: Date
  updatedAt: Date
  durationMinutes: number
  serviceNames: string
  /** Soma dos preços ATUAIS do catálogo: o agendamento não guarda o preço. */
  totalPrice: number
  clientName: string | null
  /** Só os 4 últimos dígitos ("••••-5678"). */
  phoneTail: string | null
  barberName: string
  barbershopName: string
  address: string
  /** 55 + DDD + número, ou `null` sem telefone válido no cadastro. */
  whatsAppNumber: string | null
  canCancel: boolean
  /**
   * Relação com quem está vendo: sem dono, da conta logada, ou de outra conta.
   * Nunca diz QUAL é a outra conta.
   */
  ownership: BookingLinkOwnership
  isLoggedIn: boolean
}

export const findBookingByToken = async (
  token: unknown,
  now = new Date(),
): Promise<BookingLinkData | null> => {
  if (!isBookingAccessToken(token)) return null

  const [booking, barbershop, session] = await Promise.all([
    db.booking.findUnique({
      where: { accessToken: token },
      select: {
        id: true,
        status: true,
        date: true,
        updatedAt: true,
        durationMinutes: true,
        guestName: true,
        // Nome histórico: telefone de todo agendamento. Só sai mascarado.
        guestPhone: true,
        userId: true,
        // A role decide qual nome vale (`bookingClientName`); não sai daqui.
        user: { select: { name: true, role: true } },
        // Só o nome: `calendarToken` é segredo.
        barber: { select: { name: true } },
        services: {
          select: {
            service: {
              select: {
                name: true,
                price: true,
                durationMinutes: true,
                includedInOthers: true,
              },
            },
          },
          ...serviceDisplayOrder,
        },
      },
    }),
    db.barbershop.findFirst({
      select: { name: true, address: true, phone: true },
    }),
    auth(),
  ])

  if (!booking || !isBookingLinkVisible(booking, now)) return null

  const { totalPrice } = calculateBookingTotals(
    booking.services.map(({ service }) => ({
      durationMinutes: service.durationMinutes,
      includedInOthers: service.includedInOthers,
      price: Number(service.price),
    })),
  )
  const viewerId = session?.user?.id
  const ownership: BookingLinkOwnership = !booking.userId
    ? "none"
    : booking.userId === viewerId
      ? "mine"
      : "other"

  return {
    id: booking.id,
    status: booking.status,
    date: booking.date,
    updatedAt: booking.updatedAt,
    durationMinutes: booking.durationMinutes,
    serviceNames: booking.services
      .map(({ service }) => service.name)
      .join(" + "),
    totalPrice,
    clientName: bookingClientName(booking),
    phoneTail: maskPhoneTail(booking.guestPhone),
    barberName: booking.barber.name,
    barbershopName: barbershop?.name ?? "Nobre Barbearia",
    address: barbershop?.address ?? "",
    whatsAppNumber: barbershopWhatsAppNumber(barbershop?.phone),
    canCancel: canCancelBooking(booking, now),
    ownership,
    isLoggedIn: Boolean(viewerId),
  }
}
