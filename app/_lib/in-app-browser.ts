/**
 * Navegador embutido de app (Instagram, Facebook, TikTok...), lido do user
 * agent.
 *
 * O Google recusa o login dentro desses navegadores (erro 403
 * `disallowed_useragent`), e eles guardam pouco os dados do aparelho. A tela
 * usa isto só para orientar o cliente a abrir o site no navegador do celular:
 * nada é bloqueado, guardado nem enviado ao servidor.
 *
 * Puro de propósito (recebe o user agent): o componente lê
 * `navigator.userAgent` depois de montar, para o HTML do servidor e o
 * primeiro render baterem.
 */

export type InAppBrowserApp =
  | "instagram"
  | "facebook"
  | "tiktok"
  | "linkedin"
  | "snapchat"
  | "line"
  | "android-webview"

export type InAppBrowserPlatform = "ios" | "android" | "other"

export interface InAppBrowser {
  app: InAppBrowserApp
  platform: InAppBrowserPlatform
}

/**
 * Marcas de cada app no user agent. A ordem importa: o Messenger e o
 * Instagram também podem trazer `FBAV`/`FB_IAB`, e a marca genérica de
 * WebView do Android (`; wv)`) fica por último.
 */
const APP_PATTERNS: ReadonlyArray<readonly [InAppBrowserApp, RegExp]> = [
  ["instagram", /\bInstagram\b/i],
  // Facebook e Messenger: FBAN/FBAV (iPhone), FB_IAB/FB4A (Android),
  // FBIOS, MessengerForiOS, Orca-Android (Messenger no Android).
  [
    "facebook",
    /FBAN\/|FBAV\/|FB_IAB\/|FB4A|FBIOS|MessengerForiOS|MessengerLite|Orca-Android/,
  ],
  // TikTok: musical_ly (app internacional), trill, BytedanceWebview,
  // ByteLocale.
  ["tiktok", /musical_ly|\btrill_|BytedanceWebview|ByteLocale|\bTikTok\b/i],
  ["linkedin", /LinkedInApp/i],
  ["snapchat", /Snapchat/i],
  ["line", /\bLine\/\d/],
]

/** WebView do Android: o Chrome de verdade não traz o `wv`. */
const ANDROID_WEBVIEW = /Android.*;\s?wv\)/

const detectPlatform = (userAgent: string): InAppBrowserPlatform => {
  if (/iPhone|iPad|iPod/i.test(userAgent)) return "ios"
  if (/Android/i.test(userAgent)) return "android"
  return "other"
}

/** O navegador embutido do user agent, ou `null` num navegador comum. */
export const detectInAppBrowser = (
  userAgent: string | null | undefined,
): InAppBrowser | null => {
  if (!userAgent) return null

  const match = APP_PATTERNS.find(([, pattern]) => pattern.test(userAgent))
  const app: InAppBrowserApp | null = match
    ? match[0]
    : ANDROID_WEBVIEW.test(userAgent)
      ? "android-webview"
      : null

  return app ? { app, platform: detectPlatform(userAgent) } : null
}

/**
 * Link `intent://` que pede ao Android para abrir a página no Chrome.
 *
 * Sem `S.browser_fallback_url` de propósito: o fallback abriria a mesma
 * página dentro do próprio navegador embutido. Se o Chrome não abrir, a tela
 * mostra a instrução dos três pontinhos.
 */
export const chromeIntentUrl = (pageUrl: string): string | null => {
  let url: URL
  try {
    url = new URL(pageUrl)
  } catch {
    return null
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null

  const scheme = url.protocol.slice(0, -1)
  return `intent://${url.host}${url.pathname}${url.search}#Intent;scheme=${scheme};package=com.android.chrome;end`
}
