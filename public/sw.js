/*
 * Service worker do painel do barbeiro (registrado só em /admin, com escopo
 * /admin). Faz duas coisas: mostra a notificação push que chega e abre o
 * painel no toque. Não tem `fetch`: não intercepta pedido nenhum e não guarda
 * nada em cache.
 *
 * Arquivo público: não pode ter dado nenhum. Título e texto vêm no próprio
 * push, criptografado de ponta a ponta pelo Web Push.
 */

const FALLBACK_TITLE = "Nobre Barbearia"
const ICON = "/admin-icons/icon-192.png"
const BADGE = "/admin-icons/badge-96.png"
const OPEN_URL = "/admin"

/**
 * Endereço que o toque abre: o que veio no push, se for uma página do painel
 * neste mesmo site; senão, /admin.
 */
const safeUrl = (value) => {
  if (typeof value !== "string") return OPEN_URL
  try {
    const url = new URL(value, self.location.origin)
    if (url.origin !== self.location.origin) return OPEN_URL
    if (url.pathname !== OPEN_URL && !url.pathname.startsWith(`${OPEN_URL}/`)) {
      return OPEN_URL
    }
    return `${url.pathname}${url.search}`
  } catch {
    return OPEN_URL
  }
}

self.addEventListener("install", () => {
  self.skipWaiting()
})

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim())
})

self.addEventListener("push", (event) => {
  let data = {}
  try {
    data = event.data ? event.data.json() : {}
  } catch {
    data = {}
  }

  const title =
    typeof data.title === "string" && data.title ? data.title : FALLBACK_TITLE
  const body = typeof data.body === "string" ? data.body : ""
  const tag = typeof data.tag === "string" && data.tag ? data.tag : undefined

  // Todo push tem de virar notificação visível: o Safari cancela a assinatura
  // de quem recebe push e não mostra nada.
  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: ICON,
      badge: BADGE,
      lang: "pt-BR",
      // Mesma tag substitui a anterior (o "cancelado" no lugar do "novo") e,
      // com `renotify`, toca de novo em vez de trocar em silêncio.
      ...(tag && { tag, renotify: true }),
      data: { url: safeUrl(data.url) },
    }),
  )
})

self.addEventListener("notificationclick", (event) => {
  event.notification.close()
  const target = safeUrl(event.notification.data && event.notification.data.url)

  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      })
      const scope = new URL(OPEN_URL, self.location.origin).pathname
      const open = windows.find((client) =>
        new URL(client.url).pathname.startsWith(scope),
      )
      if (open) {
        // Leva a janela já aberta para o dia do agendamento. Sem controle
        // sobre ela, `navigate` falha: abre uma janela nova.
        try {
          const navigated = await open.navigate(target)
          await (navigated || open).focus()
          return
        } catch {
          // Segue para abrir uma janela.
        }
      }
      await self.clients.openWindow(target)
    })(),
  )
})
