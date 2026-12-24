import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

// Actions de /admin/notificacoes com banco em memória (só o que elas usam) e o
// web-push sem rede: o envio é espionado e o erro do serviço de push é o
// `WebPushError` de verdade da biblioteca.

const { requireBarbeiro, db, state, headerStore, sendNotification } =
  vi.hoisted(() => {
    type Row = {
      id: string
      userId: string
      endpoint: string
      p256dh: string
      auth: string
      userAgent: string | null
    }
    const state = { rows: [] as Row[], calls: [] as string[] }
    const matches = (row: Row, where: Partial<Row>) =>
      Object.entries(where).every(
        ([key, value]) => row[key as keyof Row] === value,
      )
    const pushSubscription = {
      upsert: async ({
        where,
        create,
        update,
      }: {
        where: { endpoint: string }
        create: Omit<Row, "id">
        update: Partial<Row>
      }) => {
        state.calls.push("upsert")
        const found = state.rows.find((row) => row.endpoint === where.endpoint)
        if (found) {
          Object.assign(found, update)
          return { id: found.id }
        }
        const row = { id: `p${state.rows.length + 1}`, ...create }
        state.rows.push(row)
        return { id: row.id }
      },
      deleteMany: async ({ where }: { where: Partial<Row> }) => {
        state.calls.push("deleteMany")
        const before = state.rows.length
        state.rows = state.rows.filter((row) => !matches(row, where))
        return { count: before - state.rows.length }
      },
      findFirst: async ({ where }: { where: Partial<Row> }) => {
        state.calls.push("findFirst")
        const found = state.rows.find((row) => matches(row, where))
        return found ? { ...found } : null
      },
    }
    const headerStore = { userAgent: "" as string | null }
    return {
      requireBarbeiro: vi.fn(async () => ({
        user: { id: "barbeiro-sessao", role: "BARBEIRO" },
      })),
      db: { pushSubscription },
      state,
      headerStore,
      sendNotification: vi.fn(async () => ({ statusCode: 201 })),
    }
  })

vi.mock("server-only", () => ({}))
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }))
vi.mock("next/headers", () => ({
  headers: async () => {
    state.calls.push("headers")
    return new Headers(
      headerStore.userAgent ? { "user-agent": headerStore.userAgent } : {},
    )
  },
}))
vi.mock("@/app/_lib/auth", () => ({ requireBarbeiro }))
vi.mock("@/app/_lib/prisma", () => ({ db }))
vi.mock("web-push", async (importOriginal) => {
  const actual = (await importOriginal()) as { default?: object }
  const mod = (actual.default ?? actual) as object
  return { default: { ...mod, sendNotification } }
})

const { savePushSubscription, removePushSubscription, sendTestPush } =
  await import("./actions")
const { default: webpush } = await import("web-push")
const { TEST_PUSH_PAYLOAD } = await import("@/app/_lib/push-subscription")

const ENDPOINT =
  "https://fcm.googleapis.com/fcm/send/aparelho-do-barbeiro:APA91b"
const OTHER_ENDPOINT = "https://web.push.apple.com/QOutro-aparelho"
const P256DH = `B${"x".repeat(86)}`
const AUTH = "a".repeat(22)
const subscriptionJson = (endpoint = ENDPOINT) => ({
  endpoint,
  expirationTime: null,
  keys: { p256dh: P256DH, auth: AUTH },
})

const ANDROID_CHROME =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"

/** Simula o `redirect()` de quem não é barbeiro: lança antes de tudo. */
const denyAccess = () =>
  requireBarbeiro.mockImplementationOnce(async () => {
    throw new Error("NEXT_REDIRECT")
  })

beforeEach(() => {
  process.env.VAPID_PUBLIC_KEY = "BChavePublicaDeTeste"
  process.env.VAPID_PRIVATE_KEY = "chave-privada-de-teste"
  process.env.VAPID_SUBJECT = "mailto:contato@example.com"
  state.rows = []
  state.calls = []
  headerStore.userAgent = ANDROID_CHROME
  requireBarbeiro.mockClear()
  sendNotification.mockReset()
  sendNotification.mockResolvedValue({ statusCode: 201 })
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe("acesso: as três actions exigem barbeiro antes de tudo", () => {
  it.each([
    ["savePushSubscription", () => savePushSubscription(subscriptionJson())],
    ["removePushSubscription", () => removePushSubscription(ENDPOINT)],
    ["sendTestPush", () => sendTestPush(ENDPOINT)],
  ])("%s sem barbeiro não lê, não grava e não envia", async (_, run) => {
    state.rows.push({
      id: "p1",
      userId: "barbeiro-sessao",
      endpoint: ENDPOINT,
      p256dh: P256DH,
      auth: AUTH,
      userAgent: null,
    })
    denyAccess()

    await expect(run()).rejects.toThrow("NEXT_REDIRECT")
    expect(state.calls).toEqual([])
    expect(state.rows).toHaveLength(1)
    expect(sendNotification).not.toHaveBeenCalled()
  })

  it("`await requireBarbeiro()` é a primeira linha de cada action e da página", () => {
    const dir = fileURLToPath(new URL(".", import.meta.url))
    const actions = readFileSync(`${dir}actions.ts`, "utf8")
    for (const name of [
      "savePushSubscription",
      "removePushSubscription",
      "sendTestPush",
    ]) {
      const body = actions.split(`export const ${name} = async`)[1]
      expect(body, name).toBeDefined()
      const firstLine = body
        .slice(body.indexOf("=> {") + 4)
        .trim()
        .split(/\r?\n/)[0]
      expect(firstLine, name).toBe("const session = await requireBarbeiro()")
    }

    const page = readFileSync(`${dir}page.tsx`, "utf8")
    const pageBody = page.split(
      "const AdminNotificacoesPage = async () => {",
    )[1]
    const firstCode = pageBody
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line && !line.startsWith("//"))
    expect(firstCode).toBe("const session = await requireBarbeiro()")
  })
})

describe("savePushSubscription", () => {
  it("liga a assinatura ao usuário da sessão, nunca a um id do navegador", async () => {
    const result = await savePushSubscription({
      ...subscriptionJson(),
      userId: "outro-usuario",
    })

    expect(result).toEqual({ success: true })
    expect(state.rows).toEqual([
      {
        id: "p1",
        userId: "barbeiro-sessao",
        endpoint: ENDPOINT,
        p256dh: P256DH,
        auth: AUTH,
        userAgent: "Chrome · Android",
      },
    ])
  })

  it("o mesmo aparelho ativado por outro barbeiro passa a ser de quem está logado", async () => {
    state.rows.push({
      id: "p1",
      userId: "barbeiro-anterior",
      endpoint: ENDPOINT,
      p256dh: "velha",
      auth: "velha",
      userAgent: null,
    })

    expect(await savePushSubscription(subscriptionJson())).toEqual({
      success: true,
    })
    expect(state.rows).toHaveLength(1)
    expect(state.rows[0]).toMatchObject({
      userId: "barbeiro-sessao",
      p256dh: P256DH,
      auth: AUTH,
    })
  })

  it.each([
    ["sem objeto", null],
    [
      "endpoint http",
      { ...subscriptionJson(), endpoint: "http://fcm.googleapis.com/x" },
    ],
    [
      "endpoint fora dos serviços de push",
      { ...subscriptionJson(), endpoint: "https://intranet.example.com/x" },
    ],
    ["sem chaves", { endpoint: ENDPOINT }],
    [
      "chave curta",
      { endpoint: ENDPOINT, keys: { p256dh: "abc", auth: AUTH } },
    ],
  ])("recusa assinatura inválida (%s) sem gravar", async (_, input) => {
    const result = await savePushSubscription(input)
    expect(result).toMatchObject({ success: false, reason: "invalid" })
    expect(state.rows).toEqual([])
  })
})

describe("removePushSubscription", () => {
  it("apaga só a assinatura do barbeiro da sessão", async () => {
    state.rows.push(
      {
        id: "p1",
        userId: "barbeiro-sessao",
        endpoint: ENDPOINT,
        p256dh: P256DH,
        auth: AUTH,
        userAgent: null,
      },
      {
        id: "p2",
        userId: "outro-barbeiro",
        endpoint: OTHER_ENDPOINT,
        p256dh: P256DH,
        auth: AUTH,
        userAgent: null,
      },
    )

    expect(await removePushSubscription(OTHER_ENDPOINT)).toEqual({
      success: true,
    })
    expect(state.rows.map((row) => row.id)).toEqual(["p1", "p2"])

    expect(await removePushSubscription(ENDPOINT)).toEqual({ success: true })
    expect(state.rows.map((row) => row.id)).toEqual(["p2"])
  })
})

describe("sendTestPush", () => {
  const ownRow = () => ({
    id: "p1",
    userId: "barbeiro-sessao",
    endpoint: ENDPOINT,
    p256dh: P256DH,
    auth: AUTH,
    userAgent: null,
  })

  it("envia o teste para o aparelho do barbeiro, sem dado pessoal no conteúdo", async () => {
    state.rows.push(ownRow())

    const result = await sendTestPush(ENDPOINT)

    expect(result).toEqual({ success: true })
    expect(sendNotification).toHaveBeenCalledTimes(1)
    const [subscription, payload, options] = sendNotification.mock
      .calls[0] as unknown as [
      { endpoint: string; keys: { p256dh: string; auth: string } },
      string,
      {
        vapidDetails: { subject: string; publicKey: string; privateKey: string }
      },
    ]
    expect(subscription).toEqual({
      endpoint: ENDPOINT,
      keys: { p256dh: P256DH, auth: AUTH },
    })
    expect(JSON.parse(payload)).toEqual(TEST_PUSH_PAYLOAD)
    expect(Object.keys(JSON.parse(payload)).sort()).toEqual(["body", "title"])
    expect(payload).not.toMatch(/barbeiro-sessao|@|\d{4,}|https?:/)
    expect(options.vapidDetails).toEqual({
      subject: "mailto:contato@example.com",
      publicKey: "BChavePublicaDeTeste",
      privateKey: "chave-privada-de-teste",
    })
  })

  it("não envia para assinatura de outro barbeiro", async () => {
    state.rows.push({ ...ownRow(), userId: "outro-barbeiro" })

    const result = await sendTestPush(ENDPOINT)

    expect(result).toMatchObject({ success: false, reason: "not-registered" })
    expect(sendNotification).not.toHaveBeenCalled()
    expect(state.rows).toHaveLength(1)
  })

  it.each([404, 410])(
    "remove a assinatura que o serviço de push dá como expirada (%i)",
    async (statusCode) => {
      state.rows.push(ownRow(), {
        ...ownRow(),
        id: "p2",
        endpoint: OTHER_ENDPOINT,
      })
      sendNotification.mockRejectedValueOnce(
        new webpush.WebPushError("expirou", statusCode, {}, "", ENDPOINT),
      )

      const result = await sendTestPush(ENDPOINT)

      expect(result).toMatchObject({ success: false, reason: "expired" })
      expect(state.rows.map((row) => row.id)).toEqual(["p2"])
    },
  )

  it("outra falha do serviço de push mantém a assinatura e não loga credencial", async () => {
    state.rows.push(ownRow())
    const error = vi.spyOn(console, "error").mockImplementation(() => {})
    sendNotification.mockRejectedValueOnce(
      new webpush.WebPushError("fora do ar", 503, {}, "corpo", ENDPOINT),
    )

    const result = await sendTestPush(ENDPOINT)

    expect(result).toMatchObject({ success: false, reason: "failed" })
    expect(state.rows).toHaveLength(1)
    const logged = JSON.stringify(error.mock.calls)
    expect(logged).toContain("503")
    expect(logged).not.toContain(ENDPOINT)
    expect(logged).not.toContain(P256DH)
    expect(logged).not.toContain(AUTH)
  })

  it("sem as chaves VAPID no servidor, avisa e não envia", async () => {
    state.rows.push(ownRow())
    delete process.env.VAPID_PRIVATE_KEY

    const result = await sendTestPush(ENDPOINT)

    expect(result).toMatchObject({ success: false, reason: "unconfigured" })
    expect(sendNotification).not.toHaveBeenCalled()
  })

  it("nenhuma resposta devolve endpoint ou chave", async () => {
    state.rows.push(ownRow())
    const results = [
      await savePushSubscription(subscriptionJson()),
      await sendTestPush(ENDPOINT),
      await removePushSubscription(ENDPOINT),
      await sendTestPush(ENDPOINT),
    ]
    const text = JSON.stringify(results)
    expect(text).not.toContain(ENDPOINT)
    expect(text).not.toContain(P256DH)
    expect(text).not.toContain(AUTH)
  })
})
