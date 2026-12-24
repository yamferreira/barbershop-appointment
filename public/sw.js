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

  // Todo push tem de virar notificação visível: o Safari cancela a assinatura
  // de quem recebe push e não mostra nada.
  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: ICON,
      badge: BADGE,
      lang: "pt-BR",
    }),
  )
})

self.addEventListener("notificationclick", (event) => {
  event.notification.close()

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
        await open.focus()
        return
      }
      await self.clients.openWindow(OPEN_URL)
    })(),
  )
})
