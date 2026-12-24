/**
 * Regras puras das assinaturas de notificação push (Web Push): o que o
 * servidor aceita do navegador, o resumo do aparelho e o texto do teste.
 *
 * `endpoint`, `p256dh` e `auth` são credenciais do aparelho. Nada aqui
 * registra ou devolve esses valores; quem chama também não pode.
 */

/** O que `PushSubscription.toJSON()` do navegador entrega, já conferido. */
export interface PushSubscriptionInput {
  endpoint: string
  p256dh: string
  auth: string
}

/**
 * Serviços de push dos navegadores. O servidor faz um POST no `endpoint`;
 * aceitar qualquer endereço deixaria a action mandar pedidos para onde o
 * navegador quisesse. Vale o host igual ou um subdomínio.
 * - fcm.googleapis.com: Chrome, Edge no Android, Samsung Internet, Opera;
 * - push.services.mozilla.com: Firefox;
 * - push.apple.com: Safari no Mac e no iPhone (web.push.apple.com);
 * - notify.windows.com: Edge no Windows.
 */
const PUSH_SERVICE_HOSTS = [
  "fcm.googleapis.com",
  "push.services.mozilla.com",
  "push.apple.com",
  "notify.windows.com",
]

const MAX_ENDPOINT_LENGTH = 2048
const BASE64URL = /^[A-Za-z0-9_-]+={0,2}$/

const isPushServiceHost = (host: string) =>
  PUSH_SERVICE_HOSTS.some(
    (allowed) => host === allowed || host.endsWith(`.${allowed}`),
  )

/** Endpoint https de um serviço de push conhecido, ou `null`. */
export const parsePushEndpoint = (value: unknown): string | null => {
  if (typeof value !== "string") return null
  const endpoint = value.trim()
  if (!endpoint || endpoint.length > MAX_ENDPOINT_LENGTH) return null
  let url: URL
  try {
    url = new URL(endpoint)
  } catch {
    return null
  }
  if (url.protocol !== "https:" || url.username || url.password) return null
  if (url.port && url.port !== "443") return null
  return isPushServiceHost(url.hostname.toLowerCase()) ? endpoint : null
}

/** Chave em base64url com o tamanho esperado (sem contar o `=` final). */
const parseKey = (value: unknown, min: number, max: number) => {
  if (typeof value !== "string" || !BASE64URL.test(value)) return null
  const length = value.replace(/=+$/, "").length
  return length >= min && length <= max ? value : null
}

/**
 * Confere a assinatura vinda do navegador (`subscription.toJSON()`). Devolve
 * só os três campos usados, ou `null` se algo não bater.
 *
 * `p256dh` é um ponto P-256 não comprimido (65 bytes = 87 caracteres) e
 * `auth`, 16 bytes (22 caracteres). Uma folga pequena para mais ou para menos.
 */
export const parsePushSubscriptionInput = (
  input: unknown,
): PushSubscriptionInput | null => {
  if (!input || typeof input !== "object") return null
  const { endpoint, keys } = input as { endpoint?: unknown; keys?: unknown }
  if (!keys || typeof keys !== "object") return null
  const { p256dh, auth } = keys as { p256dh?: unknown; auth?: unknown }

  const parsedEndpoint = parsePushEndpoint(endpoint)
  const parsedP256dh = parseKey(p256dh, 80, 100)
  const parsedAuth = parseKey(auth, 16, 32)
  if (!parsedEndpoint || !parsedP256dh || !parsedAuth) return null

  return { endpoint: parsedEndpoint, p256dh: parsedP256dh, auth: parsedAuth }
}

const BROWSERS: ReadonlyArray<readonly [string, RegExp]> = [
  ["Samsung Internet", /SamsungBrowser\//],
  ["Edge", /\bEdg(?:e|A|iOS)?\//],
  ["Opera", /\bOPR\/|\bOPiOS\//],
  ["Firefox", /\bFirefox\/|\bFxiOS\//],
  ["Chrome", /\bChrome\/|\bCriOS\//],
  ["Safari", /\bSafari\//],
]

const SYSTEMS: ReadonlyArray<readonly [string, RegExp]> = [
  ["iPhone", /\biPhone\b/],
  ["iPad", /\biPad\b/],
  ["Android", /\bAndroid\b/],
  ["Windows", /\bWindows\b/],
  ["Mac", /\bMacintosh\b/],
  ["Linux", /\bLinux\b/],
]

/**
 * Resumo legível do aparelho ("Chrome · Android"), para o barbeiro saber de
 * onde veio cada assinatura. Nunca o user agent inteiro.
 *
 * O app instalado na Tela de Início do iPhone manda um user agent sem
 * `Safari/`: lá, sem outra marca, o navegador é o Safari.
 */
export const summarizeUserAgent = (
  userAgent: string | null | undefined,
): string | null => {
  if (!userAgent) return null
  const system = SYSTEMS.find(([, pattern]) => pattern.test(userAgent))?.[0]
  let browser = BROWSERS.find(([, pattern]) => pattern.test(userAgent))?.[0]
  if (!browser && (system === "iPhone" || system === "iPad")) browser = "Safari"
  const parts = [browser, system].filter(Boolean)
  return parts.length > 0 ? parts.join(" · ") : null
}

/**
 * Conteúdo de uma notificação. Nada de telefone, link privado ou outro dado
 * além do que o barbeiro precisa ler.
 */
export interface PushPayload {
  title: string
  body: string
  /** Notificações com a mesma tag se substituem em vez de empilhar. */
  tag?: string
  /** Página do painel que o toque abre (sempre em /admin). */
  url?: string
}

/** A notificação do botão "Enviar teste". */
export const TEST_PUSH_PAYLOAD: PushPayload = {
  title: "Nobre Barbearia",
  body: "Notificação de teste: os avisos estão funcionando neste aparelho.",
}
