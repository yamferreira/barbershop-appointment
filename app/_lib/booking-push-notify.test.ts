import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

// `notifyBarbersOfBooking` com banco em memória (agendamento, usuários e
// assinaturas) e o web-push sem rede: o envio é espionado e o erro do serviço
// de push é o `WebPushError` de verdade da biblioteca.

const { db, state, sendNotification } = vi.hoisted(() => {
  type Sub = {
    id: string
    userId: string
    endpoint: string
    p256dh: string
    auth: string
  }
  const state = {
    roles: {} as Record<string, "BARBEIRO" | "CLIENTE">,
    subs: [] as Sub[],
    booking: null as null | {
      id: string
      date: Date
      guestName: string | null
      guestPhone: string | null
      accessToken: string | null
      user: { name: string | null; role: string } | null
      services: { service: { name: string } }[]
    },
    failBookingRead: false,
  }
  const db = {
    booking: {
      findUnique: async ({ where }: { where: { id: string } }) => {
        if (state.failBookingRead) throw new Error("banco fora: 11987654321")
        if (!state.booking || state.booking.id !== where.id) return null
        // Como o `select` da função: sem telefone nem token.
        const { id, date, guestName, user, services } = state.booking
        return { id, date, guestName, user, services }
      },
    },
    pushSubscription: {
      findMany: async ({
        where,
      }: {
        where: { user: { role: string }; userId?: { not: string } }
      }) =>
        state.subs
          .filter((sub) => state.roles[sub.userId] === where.user.role)
          .filter((sub) => !where.userId || sub.userId !== where.userId.not)
          .map(({ id, endpoint, p256dh, auth }) => ({
            id,
            endpoint,
            p256dh,
            auth,
          })),
      deleteMany: async ({ where }: { where: { id: { in: string[] } } }) => {
        const before = state.subs.length
        state.subs = state.subs.filter((sub) => !where.id.in.includes(sub.id))
        return { count: before - state.subs.length }
      },
    },
  }
  return {
    db,
    state,
    sendNotification: vi.fn<
      (...args: unknown[]) => Promise<{ statusCode: number }>
    >(async () => ({ statusCode: 201 })),
  }
})

vi.mock("server-only", () => ({}))
vi.mock("@/app/_lib/prisma", () => ({ db }))
vi.mock("./prisma", () => ({ db }))
vi.mock("web-push", async (importOriginal) => {
  const actual = (await importOriginal()) as { default?: object }
  const mod = (actual.default ?? actual) as object
  return { default: { ...mod, sendNotification } }
})

const { notifyBarbersOfBooking, PUSH_SEND_TIMEOUT_MS } = await import(
  "./booking-push-notify"
)
const { default: webpush } = await import("web-push")

const P256DH = `B${"x".repeat(86)}`
const AUTH = "a".repeat(22)
const endpointOf = (name: string) =>
  `https://fcm.googleapis.com/fcm/send/${name}`
const sub = (id: string, userId: string) => ({
  id,
  userId,
  endpoint: endpointOf(id),
  p256dh: P256DH,
  auth: AUTH,
})
const PHONE = "11987654321"
const TOKEN = "tokenSecretoDoLinkPrivado_abcdefghijklmnopqrstu"
const NOW = new Date("2026-12-24T18:00:00-03:00")
/** No formato real dos ids de agendamento (UUID). */
const BOOKING_ID = "5f0c9a3e-7b2d-4c1a-9e8f-a1b2c3d4e5f6"

/** Endpoints que receberam envio. */
const sentTo = () =>
  sendNotification.mock.calls.map(
    (call) => (call[0] as { endpoint: string }).endpoint,
  )

beforeEach(() => {
  process.env.VAPID_PUBLIC_KEY = "BChavePublicaDeTeste"
  process.env.VAPID_PRIVATE_KEY = "chave-privada-de-teste"
  process.env.VAPID_SUBJECT = "mailto:contato@example.com"
  state.roles = { luiz: "BARBEIRO", th: "BARBEIRO", cliente: "CLIENTE" }
  // Luiz com dois aparelhos, TH com um; a assinatura do cliente (um ex-
  // barbeiro, por exemplo) não recebe aviso de barbeiro.
  state.subs = [
    sub("luiz-celular", "luiz"),
    sub("luiz-tablet", "luiz"),
    sub("th-celular", "th"),
    sub("cliente-celular", "cliente"),
  ]
  state.booking = {
    id: BOOKING_ID,
    date: new Date("2026-12-24T19:30:00-03:00"),
    guestName: "Maria Souza",
    guestPhone: PHONE,
    accessToken: TOKEN,
    user: null,
    services: [{ service: { name: "Corte" } }],
  }
  state.failBookingRead = false
  sendNotification.mockReset()
  sendNotification.mockResolvedValue({ statusCode: 201 })
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe("notifyBarbersOfBooking", () => {
  it("agendamento de visitante avisa todos os aparelhos de todos os barbeiros", async () => {
    await notifyBarbersOfBooking(
      { bookingId: BOOKING_ID, event: "created", actorUserId: null },
      NOW,
    )

    expect(sentTo().sort()).toEqual(
      [
        endpointOf("luiz-celular"),
        endpointOf("luiz-tablet"),
        endpointOf("th-celular"),
      ].sort(),
    )
    const payload = JSON.parse(sendNotification.mock.calls[0][1] as string)
    expect(payload).toEqual({
      title: "Novo agendamento",
      body: "Maria Souza · Corte · hoje às 19:30",
      tag: `booking-${BOOKING_ID}`,
      url: `/admin/agendamentos?data=2026-12-24&destaque=${BOOKING_ID}`,
    })
  })

  it("quem fez a ação não recebe o próprio aviso; os outros barbeiros recebem", async () => {
    await notifyBarbersOfBooking(
      { bookingId: BOOKING_ID, event: "created", actorUserId: "luiz" },
      NOW,
    )
    expect(sentTo()).toEqual([endpointOf("th-celular")])
  })

  it("o conteúdo enviado não tem telefone nem token do link", async () => {
    await notifyBarbersOfBooking(
      { bookingId: BOOKING_ID, event: "cancelled", actorUserId: null },
      NOW,
    )
    for (const call of sendNotification.mock.calls) {
      const payload = call[1] as string
      expect(payload).not.toContain(PHONE)
      expect(payload).not.toContain(TOKEN)
      expect(JSON.parse(payload).title).toBe("Agendamento cancelado")
    }
  })

  it.each([404, 410])(
    "remove a assinatura que o serviço de push dá como expirada (%i) e segue com as outras",
    async (statusCode) => {
      sendNotification.mockImplementation(async (subscription: unknown) => {
        if (
          (subscription as { endpoint: string }).endpoint ===
          endpointOf("luiz-tablet")
        ) {
          throw new webpush.WebPushError(
            "expirou",
            statusCode,
            {},
            "",
            endpointOf("luiz-tablet"),
          )
        }
        return { statusCode: 201 }
      })

      await notifyBarbersOfBooking(
        { bookingId: BOOKING_ID, event: "created", actorUserId: null },
        NOW,
      )

      expect(sendNotification).toHaveBeenCalledTimes(3)
      expect(state.subs.map((s) => s.id)).toEqual([
        "luiz-celular",
        "th-celular",
        "cliente-celular",
      ])
    },
  )

  it("falha e demora no envio: não lança, não apaga e não loga dado", async () => {
    vi.useFakeTimers()
    const error = vi.spyOn(console, "error").mockImplementation(() => {})
    sendNotification.mockImplementation(async (subscription: unknown) => {
      const { endpoint } = subscription as { endpoint: string }
      if (endpoint === endpointOf("luiz-celular")) {
        throw new webpush.WebPushError("fora do ar", 503, {}, "corpo", endpoint)
      }
      if (endpoint === endpointOf("luiz-tablet")) {
        // Nunca responde: o tempo limite encerra.
        return new Promise(() => {})
      }
      return { statusCode: 201 }
    })

    const done = notifyBarbersOfBooking(
      { bookingId: BOOKING_ID, event: "created", actorUserId: null },
      NOW,
    )
    await vi.advanceTimersByTimeAsync(PUSH_SEND_TIMEOUT_MS + 10)
    await expect(done).resolves.toBeUndefined()

    expect(state.subs).toHaveLength(4)
    const logged = JSON.stringify(error.mock.calls)
    expect(logged).toContain("1 enviado(s), 0 expirado(s), 2 falha(s)")
    for (const secret of [
      endpointOf("luiz-celular"),
      endpointOf("luiz-tablet"),
      P256DH,
      AUTH,
      "Maria",
      PHONE,
    ]) {
      expect(logged).not.toContain(secret)
    }
  })

  it("erro ao ler o banco não lança e não loga o erro", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {})
    state.failBookingRead = true

    await expect(
      notifyBarbersOfBooking(
        { bookingId: BOOKING_ID, event: "created", actorUserId: null },
        NOW,
      ),
    ).resolves.toBeUndefined()

    expect(sendNotification).not.toHaveBeenCalled()
    expect(JSON.stringify(error.mock.calls)).not.toContain(PHONE)
  })

  it("sem as chaves VAPID, não lê nada e não envia", async () => {
    delete process.env.VAPID_PRIVATE_KEY
    const read = vi.spyOn(db.booking, "findUnique")

    await notifyBarbersOfBooking(
      { bookingId: BOOKING_ID, event: "created", actorUserId: null },
      NOW,
    )

    expect(read).not.toHaveBeenCalled()
    expect(sendNotification).not.toHaveBeenCalled()
  })

  it("passa o tempo limite também para o web-push", async () => {
    await notifyBarbersOfBooking(
      { bookingId: BOOKING_ID, event: "created", actorUserId: "th" },
      NOW,
    )
    const options = sendNotification.mock.calls[0][2] as { timeout?: number }
    expect(options.timeout).toBe(PUSH_SEND_TIMEOUT_MS)
  })
})
