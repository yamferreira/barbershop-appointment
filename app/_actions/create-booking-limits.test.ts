import { beforeEach, describe, expect, it, vi } from "vitest"
import { resetFakeDb, state, type FakeBooking } from "../_test/fake-db"
import { barbershopDateTime } from "../_lib/timezone"
import {
  GUEST_BOOKING_LIMIT_MESSAGE,
  MAX_ACTIVE_BOOKINGS_GUEST,
  MAX_ACTIVE_BOOKINGS_USER,
  USER_BOOKING_LIMIT_MESSAGE,
} from "../_lib/booking-limits"

// Limites de agendamentos futuros por tipo de quem agenda: visitante,
// CLIENTE e BARBEIRO. Banco falso em memória: nada aqui toca o Postgres. Roda
// nos dois fusos (`npm test`).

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
const OTHER_PHONE = "11988887777"
const token = (char: string) => char.repeat(43)

const CLIENT: Session = {
  user: { id: "u-cliente", name: "Cliente Conta", role: "CLIENTE" },
}
const BARBER: Session = {
  user: { id: "u-luiz", name: "Luiz Fernando Teste", role: "BARBEIRO" },
}

/** Horários livres em sequência, para várias tentativas no mesmo dia. */
const TIMES = ["09:00", "09:30", "10:00", "10:30", "11:00", "11:30", "13:00"]

const book = (
  time: string,
  extra: { phone?: string; guestName?: string; deviceTokens?: unknown } = {},
) =>
  createBooking({
    serviceIds: ["corte"],
    barberId: "luiz",
    date: barbershopDateTime(DAY, time),
    guestName: "Visitante",
    phone: PHONE,
    ...extra,
  } as Parameters<typeof createBooking>[0])

/** Agendamento já existente, no outro barbeiro para não ocupar o horário. */
const existing = (
  id: string,
  overrides: Partial<FakeBooking> = {},
): FakeBooking => ({
  id,
  barberId: "th",
  date: barbershopDateTime(DAY, "16:00"),
  durationMinutes: 30,
  status: "CONFIRMADO",
  guestPhone: PHONE,
  userId: null,
  ...overrides,
})

/** `n` agendamentos existentes, cada um num horário da tarde. */
const existingMany = (n: number, overrides: Partial<FakeBooking> = {}) =>
  Array.from({ length: n }, (_, index) =>
    existing(`e-${index}`, {
      date: barbershopDateTime(
        DAY,
        `${14 + Math.floor(index / 2)}:${index % 2 ? "30" : "00"}`,
      ),
      ...overrides,
    }),
  )

beforeEach(() => {
  resetFakeDb()
  session = null
  state.users = {
    "u-luiz": "Luiz Fernando Teste",
    "u-cliente": "Cliente Conta",
  }
  state.userRoles = { "u-luiz": "BARBEIRO", "u-cliente": "CLIENTE" }
})

describe("constantes", () => {
  it("visitante 1, conta 4", () => {
    expect(MAX_ACTIVE_BOOKINGS_GUEST).toBe(1)
    expect(MAX_ACTIVE_BOOKINGS_USER).toBe(4)
  })
})

describe("visitante", () => {
  it("com 0 agendamentos: agenda", async () => {
    expect(await book("10:00")).toMatchObject({ success: true })
  })

  it("telefone que já tem agendamento de outra pessoa NÃO recusa", async () => {
    // Agendamentos com este número, de visitante e de conta de cliente: o
    // visitante nunca é contado pelo telefone.
    state.bookings = [
      ...existingMany(2),
      existing("de-conta", {
        userId: "u-cliente",
        date: barbershopDateTime(DAY, "18:00"),
      }),
    ]
    expect(await book("10:00")).toMatchObject({ success: true })
  })

  it("com o link do aparelho, o 2º é recusado com o convite para entrar", async () => {
    const first = await book("10:00")
    if (!first.success) throw new Error("o 1º devia agendar")
    // O aparelho guardou o link do 1º e manda junto (outro telefone, até).
    const second = await book("11:00", {
      phone: OTHER_PHONE,
      deviceTokens: [first.accessToken],
    })
    expect(second).toEqual({
      success: false,
      code: "BOOKING_LIMIT",
      message: GUEST_BOOKING_LIMIT_MESSAGE,
      suggestLogin: true,
    })
    expect(state.bookings).toHaveLength(MAX_ACTIVE_BOOKINGS_GUEST)
  })

  it("a recusa não diz nada sobre o telefone digitado", async () => {
    // O mesmo aparelho no limite, uma vez com um número que tem agendamentos
    // e outra com um que não tem: a resposta é idêntica e não cita número.
    const atLimit = (guestPhone: string) => [
      existing("aparelho", {
        guestPhone: OTHER_PHONE,
        accessToken: token("a"),
        date: barbershopDateTime(DAY, "18:00"),
      }),
      ...existingMany(3, { guestPhone }),
    ]
    state.bookings = atLimit(PHONE)
    const withBookings = await book("10:00", { deviceTokens: [token("a")] })
    resetFakeDb()
    state.bookings = atLimit("11977776666")
    const withoutBookings = await book("10:00", {
      deviceTokens: [token("a")],
    })

    expect(withBookings).toEqual(withoutBookings)
    const text = JSON.stringify(withBookings)
    expect(text).not.toContain(PHONE)
    expect(text).not.toContain("91234")
    expect(text).not.toMatch(/telefone|número/i)
  })

  it("com 1 lembrado pelo aparelho, mesmo com outro telefone: recusa", async () => {
    state.bookings = [
      existing("e-1", { guestPhone: OTHER_PHONE, accessToken: token("a") }),
    ]
    expect(await book("10:00", { deviceTokens: [token("a")] })).toMatchObject({
      success: false,
      code: "BOOKING_LIMIT",
      suggestLogin: true,
    })
  })

  it("sem os tokens (aparelho limpo) e outro telefone, passa: é incentivo, não proteção", async () => {
    state.bookings = [
      existing("e-1", { guestPhone: OTHER_PHONE, accessToken: token("a") }),
    ]
    expect(await book("10:00")).toMatchObject({ success: true })
  })

  it("token do aparelho que já é de uma conta não conta para o visitante", async () => {
    state.bookings = [
      existing("e-1", {
        guestPhone: OTHER_PHONE,
        accessToken: token("a"),
        userId: "u-cliente",
      }),
    ]
    expect(await book("10:00", { deviceTokens: [token("a")] })).toMatchObject({
      success: true,
    })
  })

  it("tokens fora do formato, lista grande ou que não é lista: ignorados, sem erro", async () => {
    for (const deviceTokens of [
      "não é lista",
      ["curto", 42, null],
      Array.from({ length: 11 }, (_, i) => token(String.fromCharCode(97 + i))),
    ]) {
      resetFakeDb()
      expect(await book("10:00", { deviceTokens })).toMatchObject({
        success: true,
      })
    }
  })

  it("link de agendamento cancelado ou passado não conta", async () => {
    state.bookings = [
      existing("e-1", { status: "CANCELADO", accessToken: token("a") }),
      existing("e-2", {
        date: new Date(Date.now() - 60 * 60_000),
        accessToken: token("b"),
      }),
    ]
    expect(
      await book("10:00", { deviceTokens: [token("a"), token("b")] }),
    ).toMatchObject({ success: true })
  })

  it("o que um barbeiro marcou para este telefone não conta", async () => {
    state.bookings = existingMany(2, { userId: "u-luiz" })
    expect(await book("10:00")).toMatchObject({ success: true })
  })

  it("agendamentos sem telefone de outras pessoas não contam", async () => {
    state.bookings = existingMany(3, { guestPhone: null })
    expect(await book("10:00")).toMatchObject({ success: true })
  })
})

describe("conta de CLIENTE", () => {
  beforeEach(() => {
    session = CLIENT
  })

  it(`com 3: agenda o 4º; com 4: recusa o 5º`, async () => {
    state.bookings = existingMany(3, { userId: "u-cliente", guestPhone: null })
    expect(await book("10:00")).toMatchObject({ success: true })
    expect(state.bookings).toHaveLength(MAX_ACTIVE_BOOKINGS_USER)

    const fifth = await book("11:00")
    expect(fifth).toEqual({
      success: false,
      code: "BOOKING_LIMIT",
      message: USER_BOOKING_LIMIT_MESSAGE,
      suggestLogin: false,
    })
    expect(state.bookings).toHaveLength(MAX_ACTIVE_BOOKINGS_USER)
  })

  it("do zero: 4 tentativas passam e a 5ª é recusada", async () => {
    const results = []
    for (const time of TIMES.slice(0, 5)) results.push(await book(time))
    expect(results.map((r) => r.success)).toEqual([
      true,
      true,
      true,
      true,
      false,
    ])
  })

  it("a mensagem do limite é neutra: diz 4, sugere cancelar ou aguardar, não pede login", () => {
    expect(USER_BOOKING_LIMIT_MESSAGE).toContain(
      `${MAX_ACTIVE_BOOKINGS_USER} agendamentos futuros`,
    )
    expect(USER_BOOKING_LIMIT_MESSAGE).toMatch(/cancele/)
    expect(USER_BOOKING_LIMIT_MESSAGE).toMatch(/aguarde/)
    expect(USER_BOOKING_LIMIT_MESSAGE).not.toMatch(/login|entrar|Google/i)
  })

  it("trocar de telefone não libera vaga da conta", async () => {
    state.bookings = existingMany(4, { userId: "u-cliente" })
    expect(await book("10:00", { phone: OTHER_PHONE })).toMatchObject({
      success: false,
      code: "BOOKING_LIMIT",
    })
  })

  it("o agendamento de visitante feito antes do login conta como 1 dos 4", async () => {
    // Ainda não vinculado (o aparelho manda o token) e com outro telefone.
    state.bookings = [
      ...existingMany(3, { userId: "u-cliente", guestPhone: null }),
      existing("antes", {
        guestPhone: OTHER_PHONE,
        accessToken: token("a"),
        date: barbershopDateTime(DAY, "18:00"),
      }),
    ]
    expect(await book("10:00", { deviceTokens: [token("a")] })).toMatchObject({
      success: false,
      code: "BOOKING_LIMIT",
    })

    // Já vinculado à conta: conta pela conta, sem precisar do token.
    state.bookings[3].userId = "u-cliente"
    expect(await book("10:00")).toMatchObject({
      success: false,
      code: "BOOKING_LIMIT",
    })
  })

  it("o que um barbeiro marcou para o telefone do cliente não conta", async () => {
    state.bookings = [
      ...existingMany(3, { userId: "u-cliente", guestPhone: null }),
      existing("pelo-barbeiro-1", {
        userId: "u-luiz",
        date: barbershopDateTime(DAY, "18:00"),
      }),
      existing("pelo-barbeiro-2", {
        userId: "u-luiz",
        date: barbershopDateTime(DAY, "18:30"),
      }),
    ]
    expect(await book("10:00")).toMatchObject({ success: true })
  })

  it("flag de barbeiro vinda do navegador não tira o limite", async () => {
    state.bookings = existingMany(4, { userId: "u-cliente" })
    const forged = {
      serviceIds: ["corte"],
      barberId: "luiz",
      date: barbershopDateTime(DAY, "10:00"),
      phone: PHONE,
      role: "BARBEIRO",
      isBarber: true,
      unlimited: true,
    } as unknown as Parameters<typeof createBooking>[0]
    expect(await createBooking(forged)).toMatchObject({
      code: "BOOKING_LIMIT",
    })
  })
})

describe("conta de BARBEIRO", () => {
  it(`sem limite: passa de ${MAX_ACTIVE_BOOKINGS_USER}`, async () => {
    session = BARBER
    const results = []
    for (const time of TIMES) results.push(await book(time))
    expect(results.every((r) => r.success)).toBe(true)
    expect(state.bookings).toHaveLength(TIMES.length)
  })

  it("agenda para o telefone de um cliente que já está no limite", async () => {
    session = BARBER
    state.bookings = existingMany(4, { userId: "u-cliente" })
    expect(await book("10:00")).toMatchObject({ success: true })
  })
})
