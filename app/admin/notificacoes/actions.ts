"use server"

import { headers } from "next/headers"
import { revalidatePath } from "next/cache"
import { requireBarbeiro } from "@/app/_lib/auth"
import { db } from "@/app/_lib/prisma"
import {
  parsePushEndpoint,
  parsePushSubscriptionInput,
  summarizeUserAgent,
  TEST_PUSH_PAYLOAD,
} from "@/app/_lib/push-subscription"
import { sendPush } from "@/app/_lib/web-push"

/**
 * Assinaturas de notificação push do barbeiro. Server actions são endpoints
 * públicos: `requireBarbeiro()` vem na primeira linha de cada uma, e a
 * assinatura é sempre ligada ao usuário da SESSÃO, nunca a um id que venha do
 * navegador.
 *
 * Nenhuma resposta daqui devolve endpoint ou chave, e nada disso vai para log.
 */

const PAGE = "/admin/notificacoes"

type ActionResult =
  | { success: true }
  | {
      success: false
      /**
       * - invalid: o navegador mandou algo fora do formato;
       * - not-registered: este aparelho não está no banco (ative de novo);
       * - expired: o serviço de push disse que a assinatura morreu (já foi
       *   apagada do banco; ative de novo);
       * - unconfigured: faltam as chaves VAPID no servidor;
       * - failed: o serviço de push não aceitou agora.
       */
      reason:
        | "invalid"
        | "not-registered"
        | "expired"
        | "unconfigured"
        | "failed"
      message: string
    }

/**
 * "Ativar avisos": grava (ou atualiza) a assinatura deste aparelho para o
 * barbeiro da sessão. O mesmo aparelho ativado de novo, ou por outro
 * barbeiro, reaproveita a linha (o `endpoint` é único) e passa a ser de quem
 * está logado.
 */
export const savePushSubscription = async (
  subscription: unknown,
): Promise<ActionResult> => {
  const session = await requireBarbeiro()

  const parsed = parsePushSubscriptionInput(subscription)
  if (!parsed) {
    return {
      success: false,
      reason: "invalid",
      message: "Não deu para ativar neste navegador.",
    }
  }

  const userAgent = summarizeUserAgent((await headers()).get("user-agent"))
  const userId = session.user.id

  await db.pushSubscription.upsert({
    where: { endpoint: parsed.endpoint },
    create: { ...parsed, userId, userAgent },
    update: { p256dh: parsed.p256dh, auth: parsed.auth, userId, userAgent },
    select: { id: true },
  })

  revalidatePath(PAGE)
  return { success: true }
}

/**
 * "Desativar": apaga a assinatura deste aparelho, só se for do barbeiro da
 * sessão. Já apagada (ou de outra pessoa) conta como feito.
 */
export const removePushSubscription = async (
  endpoint: unknown,
): Promise<ActionResult> => {
  const session = await requireBarbeiro()

  const parsed = parsePushEndpoint(endpoint)
  if (!parsed) {
    return {
      success: false,
      reason: "invalid",
      message: "Não deu para desativar neste navegador.",
    }
  }

  await db.pushSubscription.deleteMany({
    where: { endpoint: parsed, userId: session.user.id },
  })

  revalidatePath(PAGE)
  return { success: true }
}

/**
 * "Enviar teste": manda a notificação de teste (texto fixo, sem dado de
 * cliente) para este aparelho, se ele for do barbeiro da sessão. Se o serviço
 * de push responder que a assinatura expirou (404/410), ela sai do banco.
 */
export const sendTestPush = async (
  endpoint: unknown,
): Promise<ActionResult> => {
  const session = await requireBarbeiro()

  const parsed = parsePushEndpoint(endpoint)
  if (!parsed) {
    return {
      success: false,
      reason: "invalid",
      message: "Não deu para enviar o teste neste navegador.",
    }
  }

  const subscription = await db.pushSubscription.findFirst({
    where: { endpoint: parsed, userId: session.user.id },
    select: { id: true, endpoint: true, p256dh: true, auth: true },
  })
  if (!subscription) {
    return {
      success: false,
      reason: "not-registered",
      message: "Este aparelho não está cadastrado. Ative os avisos de novo.",
    }
  }

  const result = await sendPush(subscription, TEST_PUSH_PAYLOAD)
  if (result.ok) return { success: true }

  if (result.reason === "expired") {
    await db.pushSubscription.deleteMany({ where: { id: subscription.id } })
    revalidatePath(PAGE)
    return {
      success: false,
      reason: "expired",
      message: "Os avisos deste aparelho expiraram. Ative de novo.",
    }
  }
  if (result.reason === "unconfigured") {
    return {
      success: false,
      reason: "unconfigured",
      message: "As notificações ainda não estão configuradas no servidor.",
    }
  }
  return {
    success: false,
    reason: "failed",
    message: "Não deu para enviar agora. Tente de novo em instantes.",
  }
}
