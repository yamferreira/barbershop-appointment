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

/** Mensagem para a janela do painel já aberta (app/_lib/admin-push-url.ts). */
const OPEN_MESSAGE = "nobre:abrir-aviso"
/** Quanto esperar a janela aberta responder antes de tentar outro caminho. */
const OPEN_ACK_TIMEOUT_MS = 1500

/** Parâmetros que o endereço do toque pode levar, cada um no seu formato. */
const ALLOWED_PARAMS = {
  data: /^\d{4}-\d{2}-\d{2}$/,
  destaque: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
}

/**
 * Endereço que o toque abre: o que veio no push, se for uma página do painel
 * neste mesmo site, só com os parâmetros conhecidos e válidos; senão, /admin.
 * Mesmas regras de `sanitizeAdminPushUrl` (app/_lib/admin-push-url.ts).
 */
const safeUrl = (value) => {
  if (typeof value !== "string") return OPEN_URL
  try {
    const url = new URL(value, self.location.origin)
    if (url.origin !== self.location.origin) return OPEN_URL
    if (url.pathname !== OPEN_URL && !url.pathname.startsWith(`${OPEN_URL}/`)) {
      return OPEN_URL
    }
    const params = new URLSearchParams()
    for (const [name, pattern] of Object.entries(ALLOWED_PARAMS)) {
      const param = url.searchParams.get(name)
      if (param !== null && pattern.test(param)) params.set(name, param)
    }
    const query = params.toString()
    return `${url.pathname}${query ? `?${query}` : ""}`
  } catch {
    return OPEN_URL
  }
}

/**
 * Pede à janela já aberta que vá para `url` pela navegação do próprio app
 * (sem recarregar). `true` só se ela responder a tempo.
 */
const askWindowToOpen = (client, url) =>
  new Promise((resolve) => {
    let timer
    try {
      const channel = new MessageChannel()
      timer = setTimeout(() => resolve(false), OPEN_ACK_TIMEOUT_MS)
      channel.port1.onmessage = (event) => {
        clearTimeout(timer)
        resolve(Boolean(event.data && event.data.ok))
      }
      client.postMessage({ type: OPEN_MESSAGE, url }, [channel.port2])
    } catch {
      clearTimeout(timer)
      resolve(false)
    }
  })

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
      const panels = windows.filter((client) => {
        const path = new URL(client.url).pathname
        return path === scope || path.startsWith(`${scope}/`)
      })
      // A que está em primeiro plano, se houver; senão, a primeira.
      const open = panels.find((client) => client.focused) || panels[0]

      if (open) {
        // Foca primeiro, enquanto o toque ainda vale como gesto do usuário.
        let focused = open
        try {
          focused = (await open.focus()) || open
        } catch {
          // Sem foco, ainda dá para mandar a mensagem.
        }
        // 1) A janela navega sozinha, sem recarregar, e destaca o agendamento.
        if (await askWindowToOpen(focused, target)) return
        // 2) Janela sem o painel carregado (ou que não respondeu): recarrega
        //    no endereço novo.
        try {
          if (await open.navigate(target)) return
        } catch {
          // `navigate` falha em janela que este worker não controla.
        }
      }
      // 3) Nenhuma janela do painel (ou nada deu certo): abre uma.
      await self.clients.openWindow(target)
    })(),
  )
})
