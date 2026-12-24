/**
 * Em que situação o aparelho está para receber os avisos do painel, e o que a
 * tela de /admin/notificacoes mostra. Puro: o componente lê `navigator`
 * depois de montar e passa os fatos para cá.
 */

import { detectInAppBrowser } from "./in-app-browser"

export type PushState =
  /** O servidor não tem as chaves VAPID: não adianta ativar. */
  | "unconfigured"
  /** Navegador embutido de app (Instagram, Facebook...). */
  | "in-app-browser"
  /** iPhone/iPad com iOS anterior ao 16.4: não há push para sites. */
  | "ios-outdated"
  /** iPhone/iPad no navegador: só o app da Tela de Início recebe push. */
  | "ios-add-to-home-screen"
  /** Navegador sem Service Worker, Push API ou notificações. */
  | "unsupported"
  /** O barbeiro (ou o sistema) bloqueou as notificações do site. */
  | "denied"
  /** Dá para ativar: falta o toque em "Ativar avisos". */
  | "can-enable"
  /** Este aparelho já recebe os avisos. */
  | "enabled"

export interface PushEnvironment {
  /** Há chave pública VAPID no servidor. */
  configured: boolean
  userAgent: string
  /** `navigator.maxTouchPoints`: o iPad se apresenta como Mac. */
  maxTouchPoints: number
  /** Aberto pelo ícone da Tela de Início (display-mode standalone). */
  standalone: boolean
  hasServiceWorker: boolean
  hasPushManager: boolean
  hasNotification: boolean
  /** `Notification.permission`, ou `null` sem a API. */
  permission: NotificationPermission | null
  /** Este navegador tem assinatura com a chave VAPID atual. */
  subscribed: boolean
}

/** iPhone, iPod ou iPad (inclusive o iPad que se diz Mac). */
export const isAppleMobile = (userAgent: string, maxTouchPoints: number) =>
  /iPhone|iPad|iPod/.test(userAgent) ||
  (/Macintosh/.test(userAgent) && maxTouchPoints > 1)

/**
 * Versão do iOS lida do user agent ("OS 17_2" no iPhone; "Version/17.2" no
 * iPad que se diz Mac), ou `null` se não der para saber.
 */
export const iosVersion = (
  userAgent: string,
): { major: number; minor: number } | null => {
  const match =
    userAgent.match(/\bOS (\d+)_(\d+)/) ??
    userAgent.match(/Version\/(\d+)\.(\d+)/)
  return match ? { major: Number(match[1]), minor: Number(match[2]) } : null
}

/** O iOS só entrega push para sites a partir do 16.4. */
const supportsIosWebPush = (version: { major: number; minor: number }) =>
  version.major > 16 || (version.major === 16 && version.minor >= 4)

export const resolvePushState = (env: PushEnvironment): PushState => {
  if (!env.configured) return "unconfigured"
  if (detectInAppBrowser(env.userAgent)) return "in-app-browser"

  // No iPhone o Safari só expõe a Push API no app da Tela de Início: fora
  // dele, o caminho é instalar, e não "navegador sem suporte".
  if (isAppleMobile(env.userAgent, env.maxTouchPoints)) {
    const version = iosVersion(env.userAgent)
    if (version && !supportsIosWebPush(version)) return "ios-outdated"
    if (!env.standalone) return "ios-add-to-home-screen"
  }

  if (!env.hasServiceWorker || !env.hasPushManager || !env.hasNotification) {
    return "unsupported"
  }
  if (env.permission === "denied") return "denied"
  if (env.permission === "granted" && env.subscribed) return "enabled"
  return "can-enable"
}

/**
 * Chave pública VAPID (base64url) nos bytes que o `pushManager.subscribe`
 * pede, e para comparar com a chave de uma assinatura que já existe.
 */
export const base64UrlToBytes = (value: string): Uint8Array<ArrayBuffer> => {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/")
  const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4)
  const binary = atob(padded)
  const bytes = new Uint8Array(new ArrayBuffer(binary.length))
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

/** Mesmos bytes: a assinatura foi feita com a chave VAPID atual. */
export const sameKey = (
  a: ArrayBuffer | ArrayBufferView | null | undefined,
  b: Uint8Array,
) => {
  if (!a) return false
  const view = ArrayBuffer.isView(a)
    ? new Uint8Array(a.buffer, a.byteOffset, a.byteLength)
    : new Uint8Array(a)
  return view.length === b.length && view.every((byte, i) => byte === b[i])
}
