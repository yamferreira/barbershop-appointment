import { beforeEach, describe, expect, it, vi } from "vitest"
import { resetFakeDb, state, type FakeBooking } from "../_test/fake-db"
import { barbershopDateTime } from "../_lib/timezone"
import { bookingClientName } from "../_lib/booking-display"
import { MAX_ACTIVE_BOOKINGS_USER } from "../_lib/booking-limits"

// Nome e telefone opcionais só para a conta do BARBEIRO, conferido pela role
// da sessão. Banco falso em memória: nada aqui toca o Postgres. Roda nos dois
// fusos (`npm test`).

vi.mock("server-only", () => ({}))
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }))
vi.mock("../_lib/prisma", async () => ({
  db: (await import("../_test/fake-db")).fakeDb,
}))

type Session = {
  user: { id: string; name?: string | null; role: "CLIENTE" | "BARBEIRO" }
} | null
// Sessão controlada por teste: `null` é visitante.
let session: Session = null
vi.mock("../_lib/auth-config", () => ({ auth: vi.fn(async () => session) }))

const { createBooking } = await import("./create-booking")

/** 2027-03-01 é segunda-feira. */
const DAY = "2027-03-01"
const PHONE = "11912345678"

const BARBER: Session = {
  user: { id: "u-luiz", name: "Luiz Fernando Teste", role: "BARBEIRO" },
}
const CLIENT: Session = {
  user: { id: "u-cliente", name: "Cliente Conta", role: "CLIENTE" },
}

const book = (extra: { guestName?: string; phone?: string }, time = "10:00") =>
  createBooking({
    serviceIds: ["corte"],
    barberId: "luiz",
    date: barbershopDateTime(DAY, time),
    ...extra,
  })

/** Como as telas leem o agendamento gravado (`bookingClientName`). */
const displayName = (booking: FakeBooking) =>
  bookingClientName({
    guestName: booking.guestName ?? null,
    user: booking.userId
      ? {
          name: state.users[booking.userId] ?? null,
          role: state.userRoles[booking.userId] ?? "CLIENTE",
        }
      : null,
  })

beforeEach(() => {
  resetFakeDb()
  session = null
  state.users = {
    "u-luiz": "Luiz Fernando Teste",
    "u-cliente": "Cliente Conta",
  }
  state.userRoles = { "u-luiz": "BARBEIRO", "u-cliente": "CLIENTE" }
})

describe("createBooking: conta do BARBEIRO", () => {
  beforeEach(() => {
    session = BARBER
  })

  it("sem nome e sem telefone: usa o nome da conta e não grava telefone", async () => {
    expect(await book({})).toMatchObject({ success: true })
    expect(state.bookings).toHaveLength(1)
    const [created] = state.bookings
    expect(created.guestName).toBe("Luiz Fernando Teste")
    expect(created.guestPhone ?? null).toBeNull()
    expect(created.userId).toBe("u-luiz")
    expect(displayName(created)).toBe("Luiz Fernando Teste")
  })

  it("campos só com espaços contam como vazios", async () => {
    expect(await book({ guestName: "   ", phone: "  " })).toMatchObject({
      success: true,
    })
    expect(state.bookings[0].guestName).toBe("Luiz Fernando Teste")
    expect(state.bookings[0].guestPhone ?? null).toBeNull()
  })

  it("só com nome: grava o nome digitado, sem telefone", async () => {
    expect(await book({ guestName: "  João   da Silva " })).toMatchObject({
      success: true,
    })
    const [created] = state.bookings
    expect(created.guestName).toBe("João da Silva")
    expect(created.guestPhone ?? null).toBeNull()
    // O nome digitado vence o da conta do barbeiro nas telas.
    expect(displayName(created)).toBe("João da Silva")
  })

  it("com telefone válido: grava só os dígitos", async () => {
    expect(await book({ phone: "(11) 91234-5678" })).toMatchObject({
      success: true,
    })
    expect(state.bookings[0].guestPhone).toBe(PHONE)
  })

  it("telefone preenchido e inválido continua recusado", async () => {
    const result = await book({ phone: "1234" })
    expect(result).toMatchObject({
      success: false,
      message: expect.stringMatching(/telefone válido/),
    })
    expect(state.bookings).toHaveLength(0)
  })

  it("conta sem nome e sem nome digitado: grava sem nome", async () => {
    session = { user: { id: "u-luiz", name: null, role: "BARBEIRO" } }
    expect(await book({})).toMatchObject({ success: true })
    expect(state.bookings[0].guestName ?? null).toBeNull()
  })

  it("não trava nem conta (sem limite)", async () => {
    await book({})
    // Só as travas de conta e da agenda do dia; nenhuma de telefone.
    // Barbeiro não tem limite: nenhuma trava de telefone nem de conta.
    expect(state.log.filter((entry) => entry === "lock:other")).toHaveLength(0)
  })

  it("sem telefone, agendamentos sem número de outras pessoas não contam no limite", async () => {
    const other = (time: string): FakeBooking => ({
      id: `o-${time}`,
      barberId: "th",
      date: barbershopDateTime(DAY, time),
      durationMinutes: 30,
      status: "CONFIRMADO",
      guestPhone: null,
      userId: `outro-${time}`,
    })
    state.bookings = [other("09:00"), other("09:30"), other("11:00")]
    expect(await book({})).toMatchObject({ success: true })
  })

  it(`sem limite: agenda mesmo com mais de ${MAX_ACTIVE_BOOKINGS_USER} futuros na conta`, async () => {
    const mine = (time: string): FakeBooking => ({
      id: `m-${time}`,
      barberId: "th",
      date: barbershopDateTime(DAY, time),
      durationMinutes: 30,
      status: "CONFIRMADO",
      guestPhone: null,
      userId: "u-luiz",
    })
    state.bookings = ["09:00", "09:30", "11:00", "11:30", "13:00"].map(mine)
    expect(await book({})).toMatchObject({ success: true })
    expect(await book({ phone: PHONE }, "15:00")).toMatchObject({
      success: true,
    })
    expect(state.bookings).toHaveLength(7)
  })
})

describe("createBooking: demais usuários continuam com nome e telefone obrigatórios", () => {
  it("CLIENTE sem telefone é recusado", async () => {
    session = CLIENT
    const result = await book({})
    expect(result).toMatchObject({
      success: false,
      message: expect.stringMatching(/telefone válido/),
    })
    expect(state.bookings).toHaveLength(0)
  })

  it("CLIENTE com telefone: o nome digitado é ignorado, vale o da conta", async () => {
    session = CLIENT
    expect(await book({ guestName: "Outro Nome", phone: PHONE })).toMatchObject(
      { success: true },
    )
    const [created] = state.bookings
    expect(created.guestName ?? null).toBeNull()
    expect(displayName(created)).toBe("Cliente Conta")
  })

  it("visitante sem telefone é recusado", async () => {
    const result = await book({ guestName: "Maria" })
    expect(result).toMatchObject({
      success: false,
      message: expect.stringMatching(/telefone válido/),
    })
    expect(state.bookings).toHaveLength(0)
  })

  it("visitante sem nome é recusado", async () => {
    const result = await book({ phone: PHONE })
    expect(result).toMatchObject({
      success: false,
      message: expect.stringMatching(/nome/),
    })
    expect(state.bookings).toHaveLength(0)
  })

  it("flag de barbeiro vinda do navegador não vale nada", async () => {
    session = CLIENT
    const forged = {
      serviceIds: ["corte"],
      barberId: "luiz",
      date: barbershopDateTime(DAY, "10:00"),
      role: "BARBEIRO",
      isBarber: true,
      user: { role: "BARBEIRO" },
    } as unknown as Parameters<typeof createBooking>[0]
    expect(await createBooking(forged)).toMatchObject({ success: false })

    session = null
    expect(
      await createBooking({ ...forged, guestName: "Maria" }),
    ).toMatchObject({ success: false })
    expect(state.bookings).toHaveLength(0)
  })
})
