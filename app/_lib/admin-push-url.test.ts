import { readFileSync } from "node:fs"
import { runInNewContext } from "node:vm"
import { afterEach, describe, expect, it, vi } from "vitest"
import { PUSH_OPEN_MESSAGE, sanitizeAdminPushUrl } from "./admin-push-url"

// O service worker (public/sw.js) roda aqui de verdade, numa caixa de areia do
// Node com um `self` falso: o mesmo arquivo que vai para o navegador.

const ORIGIN = "https://nobre.test"
const ID = "5f0c9a3e-7b2d-4c1a-9e8f-a1b2c3d4e5f6"
const SW_SOURCE = readFileSync(
  new URL("../../public/sw.js", import.meta.url),
  "utf8",
)

type Listener = (event: unknown) => void

interface FakeWindow {
  url: string
  focused?: boolean
  /** Responde à mensagem (painel carregado) ou fica calado. */
  answers?: boolean
  /** `navigate` rejeita (janela que o worker não controla). */
  navigateFails?: boolean
  messages: unknown[]
  focus: ReturnType<typeof vi.fn>
  navigate: ReturnType<typeof vi.fn>
  postMessage: (message: unknown, ports: MessagePort[]) => void
}

const fakeWindow = (
  url: string,
  options: Partial<
    Pick<FakeWindow, "focused" | "answers" | "navigateFails">
  > = {},
): FakeWindow => {
  const win: FakeWindow = {
    url: `${ORIGIN}${url}`,
    ...options,
    messages: [],
    focus: vi.fn(async () => win),
    navigate: vi.fn(async (target: string) => {
      if (win.navigateFails) throw new TypeError("sem controle")
      return { ...win, url: `${ORIGIN}${target}` }
    }),
    postMessage: (message, ports) => {
      win.messages.push(message)
      if (win.answers) ports[0].postMessage({ ok: true })
      // Fecha a porta depois (entregue a resposta) para não segurar o processo.
      setTimeout(() => ports[0].close(), 20)
    },
  }
  return win
}

const loadServiceWorker = (windows: FakeWindow[] = []) => {
  const listeners: Record<string, Listener> = {}
  const shown: { title: string; options: Record<string, unknown> }[] = []
  const openWindow = vi.fn(async () => null)
  const sandbox: Record<string, unknown> = {
    URL,
    URLSearchParams,
    MessageChannel,
    // Pela função, para os relógios falsos do Vitest valerem aqui dentro.
    setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
    clearTimeout: (timer: ReturnType<typeof setTimeout>) => clearTimeout(timer),
    location: { origin: ORIGIN },
    addEventListener: (type: string, listener: Listener) => {
      listeners[type] = listener
    },
    skipWaiting: () => {},
    registration: {
      showNotification: async (
        title: string,
        options: Record<string, unknown>,
      ) => {
        shown.push({ title, options })
      },
    },
    clients: {
      claim: async () => {},
      matchAll: async () => windows,
      openWindow,
    },
  }
  sandbox.self = sandbox
  runInNewContext(SW_SOURCE, sandbox)

  const dispatch = async (type: string, event: object) => {
    const pending: Promise<unknown>[] = []
    listeners[type]({
      ...event,
      waitUntil: (promise: Promise<unknown>) => pending.push(promise),
    })
    await Promise.all(pending)
  }

  /** Endereço que o sw.js guarda na notificação para um `url` do push. */
  const urlFromPush = async (url: unknown) => {
    shown.length = 0
    await dispatch("push", {
      data: { json: () => ({ title: "Novo agendamento", body: "", url }) },
    })
    return (shown[0].options.data as { url: string }).url
  }

  const click = (url: string) =>
    dispatch("notificationclick", {
      notification: { close: () => {}, data: { url } },
    })

  return { urlFromPush, click, openWindow }
}

afterEach(() => {
  vi.useRealTimers()
})

// Mesma tabela para o sw.js e para a conferência da página.
const CASES: [string, unknown, string][] = [
  [
    "dia com destaque",
    `/admin/agendamentos?data=2026-12-24&destaque=${ID}`,
    `/admin/agendamentos?data=2026-12-24&destaque=${ID}`,
  ],
  [
    "absoluto no mesmo site",
    `${ORIGIN}/admin/agendamentos?data=2026-12-24&destaque=${ID}`,
    `/admin/agendamentos?data=2026-12-24&destaque=${ID}`,
  ],
  [
    "destaque fora do formato cai fora",
    "/admin/agendamentos?data=2026-12-24&destaque=b1",
    "/admin/agendamentos?data=2026-12-24",
  ],
  [
    "destaque com html cai fora",
    "/admin/agendamentos?destaque=%3Cscript%3Ealert(1)%3C%2Fscript%3E",
    "/admin/agendamentos",
  ],
  [
    "parâmetro desconhecido cai fora",
    `/admin/agendamentos?data=2026-12-24&destaque=${ID}&next=https://evil.example`,
    `/admin/agendamentos?data=2026-12-24&destaque=${ID}`,
  ],
  [
    "dia inválido cai fora",
    "/admin/agendamentos?data=amanha",
    "/admin/agendamentos",
  ],
  ["âncora cai fora", "/admin/agendamentos#x", "/admin/agendamentos"],
  ["outra tela do painel", "/admin/notificacoes", "/admin/notificacoes"],
  ["outro site", "https://evil.example/admin/agendamentos", "/admin"],
  ["outro site sem protocolo", "//evil.example/admin", "/admin"],
  ["fora do painel", "/bookings", "/admin"],
  ["prefixo parecido", "/adminx/agendamentos", "/admin"],
  ["subindo de pasta", "/admin/../api/agendamento/x.ics", "/admin"],
  ["javascript:", "javascript:alert(1)", "/admin"],
  ["não é texto", 42, "/admin"],
]

describe("endereço do toque no aviso: só dentro de /admin", () => {
  it.each(CASES)("página (%s)", (_name, input, expected) => {
    expect(sanitizeAdminPushUrl(input, ORIGIN)).toBe(expected)
  })

  it.each(CASES)("sw.js (%s)", async (_name, input, expected) => {
    expect(await loadServiceWorker().urlFromPush(input)).toBe(expected)
  })
})

describe("toque no aviso com o painel já aberto", () => {
  const target = `/admin/agendamentos?data=2026-12-24&destaque=${ID}`

  it("painel aberto e carregado: foca e manda o endereço, sem recarregar nem abrir outra", async () => {
    const panel = fakeWindow("/admin/agendamentos", { answers: true })
    const sw = loadServiceWorker([panel])

    await sw.click(target)

    expect(panel.focus).toHaveBeenCalledOnce()
    expect(panel.messages).toEqual([{ type: PUSH_OPEN_MESSAGE, url: target }])
    expect(panel.navigate).not.toHaveBeenCalled()
    expect(sw.openWindow).not.toHaveBeenCalled()
  })

  it("prefere a janela do painel em primeiro plano; ignora as de fora do painel", async () => {
    const site = fakeWindow("/", { focused: true, answers: true })
    const background = fakeWindow("/admin", { answers: true })
    const front = fakeWindow("/admin/horarios", {
      focused: true,
      answers: true,
    })
    const sw = loadServiceWorker([site, background, front])

    await sw.click(target)

    expect(front.messages).toHaveLength(1)
    expect(background.messages).toHaveLength(0)
    expect(site.messages).toHaveLength(0)
    expect(site.focus).not.toHaveBeenCalled()
  })

  it("janela que não responde a tempo: navega nela para o endereço", async () => {
    vi.useFakeTimers()
    const panel = fakeWindow("/admin", { answers: false })
    const sw = loadServiceWorker([panel])

    const clicked = sw.click(target)
    await vi.advanceTimersByTimeAsync(2000)
    await clicked

    expect(panel.navigate).toHaveBeenCalledWith(target)
    expect(sw.openWindow).not.toHaveBeenCalled()
  })

  it("não responde e não dá para navegar: abre uma janela nova", async () => {
    vi.useFakeTimers()
    const panel = fakeWindow("/admin", { answers: false, navigateFails: true })
    const sw = loadServiceWorker([panel])

    const clicked = sw.click(target)
    await vi.advanceTimersByTimeAsync(2000)
    await clicked

    expect(sw.openWindow).toHaveBeenCalledWith(target)
  })

  it("nenhuma janela do painel: abre uma no endereço", async () => {
    const sw = loadServiceWorker([fakeWindow("/bookings")])
    await sw.click(target)
    expect(sw.openWindow).toHaveBeenCalledWith(target)
  })

  it("endereço adulterado na notificação: abre só /admin", async () => {
    const panel = fakeWindow("/admin", { answers: true })
    const sw = loadServiceWorker([panel])
    await sw.click("https://evil.example/admin?destaque=x")
    expect(panel.messages).toEqual([{ type: PUSH_OPEN_MESSAGE, url: "/admin" }])
  })
})
