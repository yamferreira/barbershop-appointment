"use server"

import { revalidatePath } from "next/cache"
import { auth } from "../_lib/auth-config"
import { isBookingAccessToken, MAX_GUEST_TOKENS } from "../_lib/booking-link"
import { db } from "../_lib/prisma"

/**
 * Vincula à conta logada os agendamentos de visitante cujo link o cliente
 * tem (tokens do aparelho, ou o da página do link). Depois disso eles
 * aparecem no card "Agendamentos" e em /bookings, em qualquer aparelho.
 *
 * Regras:
 * - exige login; o usuário vem da sessão (`auth()`), nunca de parâmetro;
 * - só agendamento CONFIRMADO, futuro e SEM dono. O `userId: null` está no
 *   where da escrita: um token nunca troca o dono de um agendamento que já tem
 *   usuário, nem numa corrida entre duas contas;
 * - não vincula por telefone, só pelo token;
 * - idempotente: o que já é da conta conta como vinculado, sem gravar de novo;
 * - a resposta diz só QUAIS dos tokens enviados estão na conta agora. Nada
 *   sobre agendamentos de outra conta, nem se o token existe.
 */

type ClaimResult =
  | { success: true; linkedTokens: string[] }
  | { success: false; message: string }

export const claimGuestBookings = async (
  tokens: unknown,
): Promise<ClaimResult> => {
  const session = await auth()
  const userId = session?.user?.id
  if (!userId) {
    return {
      success: false,
      message: "Entre com sua conta para vincular o agendamento.",
    }
  }
  if (!Array.isArray(tokens) || tokens.length > MAX_GUEST_TOKENS) {
    return { success: false, message: "Pedido inválido." }
  }
  const valid = [...new Set(tokens.filter(isBookingAccessToken))]
  if (valid.length === 0) return { success: true, linkedTokens: [] }

  const linkedTokens = await db.$transaction(async (tx) => {
    const { count } = await tx.booking.updateMany({
      where: {
        accessToken: { in: valid },
        userId: null,
        status: "CONFIRMADO",
        date: { gt: new Date() },
      },
      data: { userId },
    })
    // Os que estão na conta agora: os de agora e os de um vínculo anterior.
    const mine = await tx.booking.findMany({
      where: { accessToken: { in: valid }, userId },
      select: { accessToken: true },
    })
    return {
      count,
      tokens: mine.flatMap(({ accessToken }) =>
        accessToken ? [accessToken] : [],
      ),
    }
  })

  if (linkedTokens.count > 0) {
    revalidatePath("/")
    revalidatePath("/bookings")
  }
  return { success: true, linkedTokens: linkedTokens.tokens }
}
