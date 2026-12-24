import "server-only"
import webpush from "web-push"
import type { PushPayload, PushSubscriptionInput } from "./push-subscription"

/**
 * Envio de notificação push (Web Push com chaves VAPID, sem serviço pago).
 *
 * Variáveis de ambiente:
 * - VAPID_PUBLIC_KEY: chave pública. A única que vai para o navegador (a
 *   página de /admin/notificacoes a entrega ao `pushManager.subscribe`);
 * - VAPID_PRIVATE_KEY: chave privada. Só o servidor;
 * - VAPID_SUBJECT: contato do responsável, `mailto:...` (ou uma URL https),
 *   que o serviço de push usa se precisar avisar de algum problema.
 *
 * Nenhum log daqui leva endpoint, chave ou o erro inteiro do web-push (que
 * carrega o endpoint): só o código de status.
 */

/** Chave pública VAPID, ou `null` se o servidor não estiver configurado. */
export const getVapidPublicKey = () =>
  process.env.VAPID_PUBLIC_KEY?.trim() || null

const getVapidDetails = () => {
  const publicKey = getVapidPublicKey()
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim()
  const subject = process.env.VAPID_SUBJECT?.trim()
  if (!publicKey || !privateKey || !subject) return null
  if (!/^(mailto:|https:\/\/)/.test(subject)) return null
  return { subject, publicKey, privateKey }
}

export const isPushConfigured = () => getVapidDetails() !== null

export type PushSendResult =
  | { ok: true }
  /** O serviço de push respondeu 404/410: a assinatura não vale mais. */
  | { ok: false; reason: "expired" }
  | { ok: false; reason: "unconfigured" }
  | { ok: false; reason: "failed"; statusCode: number | null }

/** Tempo que o serviço de push guarda a notificação se o aparelho estiver off. */
const TTL_SECONDS = 60 * 60

export const sendPush = async (
  subscription: PushSubscriptionInput,
  payload: PushPayload,
  options: { timeoutMs?: number } = {},
): Promise<PushSendResult> => {
  const vapidDetails = getVapidDetails()
  if (!vapidDetails) return { ok: false, reason: "unconfigured" }

  try {
    await webpush.sendNotification(
      {
        endpoint: subscription.endpoint,
        keys: { p256dh: subscription.p256dh, auth: subscription.auth },
      },
      JSON.stringify(payload),
      {
        vapidDetails,
        TTL: TTL_SECONDS,
        urgency: "high",
        ...(options.timeoutMs && { timeout: options.timeoutMs }),
      },
    )
    return { ok: true }
  } catch (error) {
    const statusCode =
      error instanceof webpush.WebPushError ? error.statusCode : null
    if (statusCode === 404 || statusCode === 410) {
      return { ok: false, reason: "expired" }
    }
    console.error(
      `[push] envio falhou (status ${statusCode ?? "sem resposta"})`,
    )
    return { ok: false, reason: "failed", statusCode }
  }
}
