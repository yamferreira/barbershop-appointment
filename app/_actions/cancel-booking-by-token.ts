"use server"

import { revalidatePath } from "next/cache"
import {
  isBeforeCancelDeadline,
  isBookingAccessToken,
} from "../_lib/booking-link"
import { auth } from "../_lib/auth-config"
import { scheduleBookingPush } from "../_lib/booking-push-schedule"
import { db } from "../_lib/prisma"

/**
 * Cancelamento pelo link privado, sem conta. Quem tem o token cancela: ele é
 * a credencial.
 *
 * - Só CONFIRMADO e com o horário ainda à frente (`CANCEL_MIN_NOTICE_MINUTES`,
 *   zero por enquanto).
 * - Não apaga: grava CANCELADO, que o admin enxerga e que o índice único
 *   parcial `Booking_barberId_date_active_key` ignora, liberando o horário.
 * - Idempotente: cancelar de novo devolve sucesso com aviso, sem gravar nada.
 * - A resposta é só uma mensagem: nada do agendamento, nada do token. Token
 *   malformado e inexistente dão a mesma resposta.
 */

type CancelByTokenResult =
  | { success: true; alreadyCancelled: boolean; message: string }
  | { success: false; message: string }

const NOT_FOUND: CancelByTokenResult = {
  success: false,
  message: "Agendamento não encontrado. Confira o link.",
}

export const cancelBookingByToken = async (
  token: unknown,
): Promise<CancelByTokenResult> => {
  if (!isBookingAccessToken(token)) return NOT_FOUND

  // Preenchido só quando ESTE pedido mudou o status para CANCELADO: o aviso
  // aos barbeiros sai uma vez, e nunca vai na resposta.
  let cancelledBookingId: string | null = null

  const result = await db.$transaction(
    async (tx): Promise<CancelByTokenResult> => {
      const booking = await tx.booking.findUnique({
        where: { accessToken: token },
        select: { id: true, status: true, date: true },
      })
      if (!booking) return NOT_FOUND

      if (booking.status === "CANCELADO") {
        return {
          success: true,
          alreadyCancelled: true,
          message: "Este agendamento já estava cancelado.",
        }
      }
      if (booking.status === "CONCLUIDO") {
        return {
          success: false,
          message:
            "Este agendamento já foi concluído e não pode ser cancelado.",
        }
      }
      if (!isBeforeCancelDeadline(booking.date, new Date())) {
        return {
          success: false,
          message:
            "Esse horário já passou e não pode mais ser cancelado. Fale com a barbearia.",
        }
      }

      // O status entra no where: um CONCLUIDO/CANCELADO gravado entre a
      // leitura e esta escrita (o barbeiro concluindo) não é sobrescrito.
      const { count } = await tx.booking.updateMany({
        where: { id: booking.id, status: "CONFIRMADO" },
        data: { status: "CANCELADO" },
      })
      if (count === 0) {
        return {
          success: false,
          message: "Este agendamento não pode mais ser cancelado.",
        }
      }
      cancelledBookingId = booking.id
      return {
        success: true,
        alreadyCancelled: false,
        message: "Agendamento cancelado. O horário ficou livre.",
      }
    },
  )

  if (result.success && !result.alreadyCancelled) {
    revalidatePath("/")
    revalidatePath("/bookings")
    revalidatePath("/admin")
    revalidatePath("/admin/agendamentos")
  }
  if (cancelledBookingId) {
    // Quem cancelou, se estiver logado (um barbeiro com o link na mão), não
    // recebe o próprio aviso. A sessão só é lida depois da resposta.
    scheduleBookingPush(cancelledBookingId, "cancelled", async () => {
      const session = await auth()
      return session?.user?.id ?? null
    })
  }
  return result
}
