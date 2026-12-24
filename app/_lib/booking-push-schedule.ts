import "server-only"
import { after } from "next/server"
import type { BookingPushEvent } from "./booking-push"
import { notifyBarbersOfBooking } from "./booking-push-notify"

/**
 * Agenda o aviso de um agendamento para DEPOIS da resposta (`after`): quem
 * agenda ou cancela nunca espera pelo push, e uma falha no envio não volta
 * para a action. Chame só depois de o banco confirmar a mudança, e só quando
 * o status de fato mudou.
 *
 * `actor` é quem fez a ação (não recebe o próprio aviso): o id, ou uma função
 * que o descobre já depois da resposta (o cancelamento pelo link não lê a
 * sessão antes). Se ela falhar, o aviso vai para todos.
 */
export const scheduleBookingPush = (
  bookingId: string,
  event: BookingPushEvent,
  actor: string | null | (() => Promise<string | null>),
) => {
  try {
    after(async () => {
      let actorUserId: string | null = null
      if (typeof actor === "function") {
        try {
          actorUserId = await actor()
        } catch {
          actorUserId = null
        }
      } else {
        actorUserId = actor
      }
      await notifyBarbersOfBooking({ bookingId, event, actorUserId })
    })
  } catch {
    // Fora de um pedido (`after` indisponível): fica sem aviso, e a action
    // segue normalmente.
    console.error("[push] aviso de agendamento não agendado")
  }
}
