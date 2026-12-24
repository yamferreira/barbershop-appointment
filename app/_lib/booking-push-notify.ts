import "server-only"
import { serviceDisplayOrder } from "./booking-display"
import { buildBookingPushPayload, type BookingPushEvent } from "./booking-push"
import { db } from "./prisma"
import { isPushConfigured, type PushSendResult, sendPush } from "./web-push"

/**
 * Envia o aviso de um agendamento para os aparelhos dos barbeiros.
 *
 * - Vai para toda assinatura de usuário BARBEIRO, menos as de quem fez a ação
 *   (`actorUserId`): o barbeiro que agenda ou cancela não recebe o próprio
 *   aviso; os outros recebem.
 * - Cada envio tem tempo limite curto, e todos correm juntos
 *   (`Promise.allSettled`): um aparelho lento ou fora do ar não segura os
 *   outros.
 * - Assinatura que o serviço de push dá como expirada (404/410) sai do banco,
 *   como no envio de teste.
 * - Nunca lança: quem chama (depois da resposta, via `after`) não tem o que
 *   fazer com um erro. Os logs só têm contagens: nada de endpoint, chave,
 *   nome ou telefone.
 */

/** Tempo limite de cada envio, conexão incluída. */
export const PUSH_SEND_TIMEOUT_MS = 5000

const withTimeout = async (
  promise: Promise<PushSendResult>,
  ms: number,
): Promise<PushSendResult> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<PushSendResult>((resolve) => {
    timer = setTimeout(
      () => resolve({ ok: false, reason: "failed", statusCode: null }),
      ms,
    )
  })
  try {
    return await Promise.race([promise, timeout])
  } finally {
    clearTimeout(timer)
  }
}

export interface BookingPushNotice {
  bookingId: string
  event: BookingPushEvent
  /** Usuário que fez a ação, se logado. Não recebe o próprio aviso. */
  actorUserId: string | null
}

export const notifyBarbersOfBooking = async (
  { bookingId, event, actorUserId }: BookingPushNotice,
  now: Date = new Date(),
) => {
  try {
    if (!isPushConfigured()) return

    const [booking, subscriptions] = await Promise.all([
      db.booking.findUnique({
        where: { id: bookingId },
        select: {
          id: true,
          date: true,
          guestName: true,
          user: { select: { name: true, role: true } },
          services: {
            select: { service: { select: { name: true } } },
            ...serviceDisplayOrder,
          },
        },
      }),
      db.pushSubscription.findMany({
        where: {
          user: { role: "BARBEIRO" },
          ...(actorUserId && { userId: { not: actorUserId } }),
        },
        select: { id: true, endpoint: true, p256dh: true, auth: true },
      }),
    ])
    if (!booking || subscriptions.length === 0) return

    const payload = buildBookingPushPayload(event, booking, now)

    const results = await Promise.allSettled(
      subscriptions.map((subscription) =>
        withTimeout(
          sendPush(subscription, payload, { timeoutMs: PUSH_SEND_TIMEOUT_MS }),
          PUSH_SEND_TIMEOUT_MS,
        ),
      ),
    )

    const expiredIds: string[] = []
    let failed = 0
    results.forEach((result, index) => {
      if (result.status === "rejected") {
        failed++
      } else if (!result.value.ok) {
        if (result.value.reason === "expired") {
          expiredIds.push(subscriptions[index].id)
        } else {
          failed++
        }
      }
    })

    if (expiredIds.length > 0) {
      await db.pushSubscription.deleteMany({
        where: { id: { in: expiredIds } },
      })
    }
    if (failed > 0) {
      console.error(
        `[push] aviso de agendamento: ${results.length - failed - expiredIds.length} enviado(s), ` +
          `${expiredIds.length} expirado(s), ${failed} falha(s)`,
      )
    }
  } catch {
    // Sem o erro: ele pode trazer dado do agendamento ou da assinatura.
    console.error("[push] aviso de agendamento não enviado (erro interno)")
  }
}
