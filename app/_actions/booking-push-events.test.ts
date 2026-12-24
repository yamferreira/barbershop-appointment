import { readFileSync } from "node:fs"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { type FakeBooking, resetFakeDb, state } from "../_test/fake-db"
import { barbershopDateTime } from "../_lib/timezone"

// Quando as actions do cliente agendam o aviso aos barbeiros. Banco falso em
// memória; `after` guarda o callback em vez de rodar (como o Next, que só
// roda depois da resposta), e o envio em si é espionado: o que ele faz está
// em booking-push-notify.test.ts.

const { pending, after, notifyBarbersOfBooking } = vi.hoisted(() => {
  const pending: (() => Promise<void>)[] = []
  return {
    pending,
    after: vi.fn((callback: () => Promise<void>) => {
      pending.push(callback)
    }),
    notifyBarbersOfBooking: vi.fn<(...args: unknown[]) => Promise<void>>(
      async () => {},
    ),
  }
})

vi.mock("server-only", () => ({}))
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }))
vi.mock("next/server", () => ({ after }))
vi.mock("../_lib/prisma", async () => ({
  db: (await import("../_test/fake-db")).fakeDb,
}))
vi.mock("../_lib/booking-push-notify", () => ({ notifyBarbersOfBooking }))

type Session = {
  user: { id: string; name?: string | null; role: "CLIENTE" | "BARBEIRO" }
} | null
let session: Session = null
vi.mock("../_lib/auth-config", () => ({ auth: vi.fn(async () => session) }))

const { createBooking } = await import("./create-booking")
const { cancelBookingByToken } = await import("./cancel-booking-by-token")
const { deleteBooking } = await import("./delete-booking")

/** 2027-03-01 é segunda-feira. */
const DAY = "2027-03-01"
const PHONE = "11912345678"
const TOKEN = "a".repeat(43)
const LUIZ: Session = { user: { id: "u-luiz", name: "Luiz", role: "BARBEIRO" } }
const CLIENT: Session = {
  user: { id: "u-cliente", name: "Cliente Conta", role: "CLIENTE" },
}

const book = (extra: { guestName?: string; phone?: string } = {}) =>
  createBooking({
    serviceIds: ["corte"],
    barberId: "luiz",
    date: barbershopDateTime(DAY, "10:00"),
    guestName: "Maria Visitante",
    phone: PHONE,
    ...extra,
  })

const existing = (overrides: Partial<FakeBooking> = {}): FakeBooking => ({
  id: "b-1",
  barberId: "luiz",
  date: new Date(Date.now() + 48 * 60 * 60_000),
  durationMinutes: 30,
  status: "CONFIRMADO",
  guestName: "Maria Visitante",
  guestPhone: PHONE,
  accessToken: TOKEN,
  userId: null,
  ...overrides,
})

/** Roda o que o `after` guardou, como o Next depois da resposta. */
const flushAfter = async () => {
  while (pending.length > 0) await pending.shift()!()
}

beforeEach(() => {
  resetFakeDb()
  session = null
  pending.length = 0
  after.mockClear()
  notifyBarbersOfBooking.mockReset()
  notifyBarbersOfBooking.mockResolvedValue(undefined)
  state.users = { "u-luiz": "Luiz", "u-cliente": "Cliente Conta" }
  state.userRoles = { "u-luiz": "BARBEIRO", "u-cliente": "CLIENTE" }
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe("novo agendamento", () => {
  it("de visitante: avisa depois da resposta, sem excluir ninguém", async () => {
    const result = await book()

    expect(result).toMatchObject({ success: true })
    // A resposta saiu e o aviso ainda não: ele roda depois, no `after`.
    expect(notifyBarbersOfBooking).not.toHaveBeenCalled()
    expect(after).toHaveBeenCalledTimes(1)

    await flushAfter()
    expect(notifyBarbersOfBooking).toHaveBeenCalledTimes(1)
    expect(notifyBarbersOfBooking).toHaveBeenCalledWith({
      bookingId: state.bookings[0].id,
      event: "created",
      actorUserId: null,
    })
  })

  it("feito por um barbeiro: ele não recebe o próprio aviso", async () => {
    session = LUIZ
    expect(await book({ guestName: "", phone: "" })).toMatchObject({
      success: true,
    })
    await flushAfter()
    expect(notifyBarbersOfBooking).toHaveBeenCalledWith({
      bookingId: state.bookings[0].id,
      event: "created",
      actorUserId: "u-luiz",
    })
  })

  it("de cliente logado: avisa (a assinatura dele, se houvesse, ficaria de fora)", async () => {
    session = CLIENT
    expect(await book()).toMatchObject({ success: true })
    await flushAfter()
    expect(notifyBarbersOfBooking).toHaveBeenCalledWith(
      expect.objectContaining({ event: "created", actorUserId: "u-cliente" }),
    )
  })

  it("recusado: nada é agendado", async () => {
    expect(await book({ phone: "123" })).toMatchObject({ success: false })
    expect(after).not.toHaveBeenCalled()
  })

  it("falha no aviso não afeta o agendamento", async () => {
    // `after` indisponível (fora de um pedido) e envio que lança.
    after.mockImplementationOnce(() => {
      throw new Error("after fora de um pedido")
    })
    vi.spyOn(console, "error").mockImplementation(() => {})
    const first = await book()
    expect(first).toMatchObject({ success: true })
    expect(state.bookings).toHaveLength(1)

    notifyBarbersOfBooking.mockRejectedValueOnce(new Error("push fora do ar"))
    const second = await createBooking({
      serviceIds: ["corte"],
      barberId: "luiz",
      date: barbershopDateTime(DAY, "11:00"),
      guestName: "Outra Pessoa",
      phone: "11900000000",
    })
    expect(second).toMatchObject({ success: true })
    expect(state.bookings).toHaveLength(2)
    expect(state.bookings.every((b) => b.status === "CONFIRMADO")).toBe(true)
  })
})

describe("cancelamento pelo link", () => {
  it("avisa uma vez, mesmo cancelando de novo", async () => {
    state.bookings = [existing()]

    expect(await cancelBookingByToken(TOKEN)).toMatchObject({
      success: true,
      alreadyCancelled: false,
    })
    expect(await cancelBookingByToken(TOKEN)).toMatchObject({
      success: true,
      alreadyCancelled: true,
    })
    await flushAfter()

    expect(notifyBarbersOfBooking).toHaveBeenCalledTimes(1)
    expect(notifyBarbersOfBooking).toHaveBeenCalledWith({
      bookingId: "b-1",
      event: "cancelled",
      actorUserId: null,
    })
  })

  it("barbeiro logado cancelando pelo link não recebe o próprio aviso", async () => {
    state.bookings = [existing()]
    session = LUIZ
    await cancelBookingByToken(TOKEN)
    await flushAfter()
    expect(notifyBarbersOfBooking).toHaveBeenCalledWith(
      expect.objectContaining({ actorUserId: "u-luiz" }),
    )
  })

  it("a resposta não leva o id do agendamento", async () => {
    state.bookings = [existing()]
    const result = await cancelBookingByToken(TOKEN)
    expect(JSON.stringify(result)).not.toContain("b-1")
  })

  it("concluído ou já passado: não muda nada e não avisa", async () => {
    state.bookings = [
      existing({ status: "CONCLUIDO" }),
      existing({
        id: "b-2",
        accessToken: "b".repeat(43),
        date: new Date(Date.now() - 60_000),
      }),
    ]
    await cancelBookingByToken(TOKEN)
    await cancelBookingByToken("b".repeat(43))
    expect(after).not.toHaveBeenCalled()
  })
})

describe("cancelamento pela conta", () => {
  it("avisa com quem cancelou como autor, e uma vez só", async () => {
    session = CLIENT
    state.bookings = [existing({ userId: "u-cliente" })]

    expect(await deleteBooking("b-1")).toEqual({ success: true })
    expect(await deleteBooking("b-1")).toMatchObject({ success: false })
    await flushAfter()

    expect(notifyBarbersOfBooking).toHaveBeenCalledTimes(1)
    expect(notifyBarbersOfBooking).toHaveBeenCalledWith({
      bookingId: "b-1",
      event: "cancelled",
      actorUserId: "u-cliente",
    })
  })
})

describe("ações do admin não avisam", () => {
  it("Concluir, Cancelar, Reabrir e Remarcar do admin não agendam aviso", () => {
    const source = readFileSync(
      new URL("../admin/agendamentos/actions.ts", import.meta.url),
      "utf8",
    )
    expect(source).not.toMatch(/booking-push|scheduleBookingPush|notifyBarbers/)
  })
})
