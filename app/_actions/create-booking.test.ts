import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  metrics,
  resetFakeDb,
  state,
  type FakeBooking,
  type FakeTimeBlock,
} from "../_test/fake-db"
import { barbershopDateTime } from "../_lib/timezone"
import { BOOKING_TOKEN_PATTERN } from "../_lib/booking-link"
import { MAX_ACTIVE_BOOKINGS_GUEST } from "../_lib/booking-limits"

// `createBooking` de ponta a ponta, com o banco falso em memória: nada aqui
// toca o Postgres. Roda nos dois fusos (`npm test`).

vi.mock("server-only", () => ({}))
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }))
vi.mock("../_lib/prisma", async () => ({
  db: (await import("../_test/fake-db")).fakeDb,
}))
// Sem login: agendamento de convidado (nome e telefone).
vi.mock("../_lib/auth-config", () => ({ auth: vi.fn(async () => null) }))

const { createBooking } = await import("./create-booking")

/** 2027-03-01 é segunda-feira. */
const DAY = "2027-03-01"

const LUNCH: FakeTimeBlock = {
  id: "almoco",
  name: "Almoço",
  startMinute: 12 * 60,
  endMinute: 13 * 60,
  date: null,
  weekdays: [1, 2, 3, 4, 5, 6],
  validFrom: null,
  validUntil: null,
  active: true,
  barberId: null,
}

const book = (
  time: string,
  serviceIds = ["corte"],
  barberId = "luiz",
  phone = "11912345678",
) =>
  createBooking({
    serviceIds,
    barberId,
    date: barbershopDateTime(DAY, time),
    guestName: "Cliente Teste",
    phone,
  })

beforeEach(() => {
  resetFakeDb()
  state.timeBlocks = [LUNCH]
})

describe("createBooking com almoço 12:00–13:00", () => {
  it("30 min às 11:30 passa (termina 12:00)", async () => {
    expect(await book("11:30")).toMatchObject({ success: true })
    expect(state.bookings).toHaveLength(1)
  })

  it.each(["11:45", "12:00", "12:30"])(
    "30 min às %s é recusado, sem gravar",
    async (time) => {
      const result = await book(time)
      expect(result.success).toBe(false)
      expect(state.bookings).toHaveLength(0)
      if (!result.success) {
        expect(result.message).toMatch(/intervalo sem atendimento/)
        // O nome do bloqueio é do barbeiro: não vai para o cliente.
        expect(result.message).not.toMatch(/Almoço/i)
      }
    },
  )

  it("30 min às 13:00 passa", async () => {
    expect(await book("13:00")).toMatchObject({ success: true })
  })

  it("a duração é a do servidor: 1h às 11:30 cruza o almoço", async () => {
    // O cliente nunca manda a duração; "progressiva" tem 60 min no banco.
    expect((await book("11:30", ["progressiva"])).success).toBe(false)
    expect((await book("11:00", ["progressiva"])).success).toBe(true)
  })

  it("bloqueio só de outro barbeiro não atrapalha", async () => {
    state.timeBlocks = [{ ...LUNCH, barberId: "th" }]
    expect((await book("12:00", ["corte"], "luiz")).success).toBe(true)
    // Outro telefone: a recusa tem de ser pelo bloqueio, não pelo limite.
    expect(await book("12:00", ["corte"], "th", "11988887777")).toMatchObject({
      success: false,
      code: "SLOT_UNAVAILABLE",
    })
  })

  it("bloqueio inativo não atrapalha", async () => {
    state.timeBlocks = [{ ...LUNCH, active: false }]
    expect((await book("12:00")).success).toBe(true)
  })

  it("confere de novo dentro da transação, depois da trava da agenda", async () => {
    // O bloqueio "aparece" entre a primeira checagem e a transação: só o
    // `tx` enxerga. Tem de recusar mesmo assim.
    state.timeBlocks = []
    state.timeBlocksOnlyInTx = [LUNCH]

    const result = await book("12:00")
    expect(result.success).toBe(false)
    expect(state.bookings).toHaveLength(0)

    const lock = state.log.indexOf("lock:barber-day")
    const read = state.log.indexOf("timeBlock.findMany")
    expect(lock).toBeGreaterThanOrEqual(0)
    expect(read).toBeGreaterThan(lock)
    expect(state.log).not.toContain("booking.create")
  })
})

describe("createBooking: regras que não podem enfraquecer", () => {
  const existing = (
    time: string,
    overrides: Partial<FakeBooking> = {},
  ): FakeBooking => ({
    id: `b-${time}`,
    barberId: "luiz",
    date: barbershopDateTime(DAY, time),
    durationMinutes: 30,
    status: "CONFIRMADO",
    guestPhone: "11912345678",
    ...overrides,
  })

  it(`visitante: limite de ${MAX_ACTIVE_BOOKINGS_GUEST} pelos links do aparelho, nunca pelo telefone`, async () => {
    state.bookings = [
      existing("10:00", { barberId: "th", accessToken: "t".repeat(43) }),
    ]
    // Mesmo telefone, sem o link: passa (o telefone não conta).
    expect(await book("15:00")).toMatchObject({ success: true })
    // Com o link do aparelho: recusa.
    const result = await createBooking({
      serviceIds: ["corte"],
      barberId: "luiz",
      date: barbershopDateTime(DAY, "16:00"),
      guestName: "Cliente Teste",
      phone: "11988887777",
      deviceTokens: ["t".repeat(43)],
    })
    expect(result).toMatchObject({ success: false, code: "BOOKING_LIMIT" })
    expect(state.bookings).toHaveLength(2)
  })

  it("agendamento cancelado não conta no limite", async () => {
    state.bookings = [
      existing("10:00", {
        barberId: "th",
        status: "CANCELADO",
        accessToken: "t".repeat(43),
      }),
    ]
    const result = await createBooking({
      serviceIds: ["corte"],
      barberId: "luiz",
      date: barbershopDateTime(DAY, "15:00"),
      guestName: "Cliente Teste",
      phone: "11912345678",
      deviceTokens: ["t".repeat(43)],
    })
    expect(result).toMatchObject({ success: true })
  })

  it("recusa data passada, sem ir à transação", async () => {
    const result = await createBooking({
      serviceIds: ["corte"],
      barberId: "luiz",
      date: new Date(Date.now() - 60_000),
      guestName: "Cliente Teste",
      phone: "11912345678",
    })
    expect(result).toMatchObject({
      success: false,
      message: expect.stringMatching(/já passou/),
    })
    expect(metrics.transactions).toBe(0)
    expect(state.bookings).toHaveLength(0)
  })

  it("recusa data inválida", async () => {
    const result = await createBooking({
      serviceIds: ["corte"],
      barberId: "luiz",
      date: new Date("invalida"),
      guestName: "Cliente Teste",
      phone: "11912345678",
    })
    expect(result).toMatchObject({ success: false })
    expect(metrics.transactions).toBe(0)
  })

  it.each(["10:00", "09:45", "10:15"])(
    "conflito de intervalo com agendamento das 10:00 (30 min): %s recusado",
    async (time) => {
      state.bookings = [existing("10:00", { guestPhone: "11999990000" })]
      const result = await book(time)
      expect(result).toMatchObject({ success: false, code: "SLOT_UNAVAILABLE" })
      expect(state.bookings).toHaveLength(1)
    },
  )

  it("conflito só com outro barbeiro não atrapalha", async () => {
    state.bookings = [
      existing("10:00", { barberId: "th", guestPhone: "11999990000" }),
    ]
    expect(await book("10:00")).toMatchObject({ success: true })
  })

  it("dia bloqueado para o barbeiro recusa", async () => {
    state.blockedDates = [
      {
        id: "folga",
        date: new Date(`${DAY}T00:00:00Z`),
        barberId: "luiz",
        reason: null,
      },
    ]
    const result = await book("10:00")
    expect(result).toMatchObject({ success: false, code: "SLOT_UNAVAILABLE" })
    expect(state.bookings).toHaveLength(0)
    // Bloqueio só do outro barbeiro não atrapalha.
    expect((await book("10:00", ["corte"], "th")).success).toBe(true)
  })

  it("dia bloqueado para a barbearia recusa todos", async () => {
    state.blockedDates = [
      {
        id: "feriado",
        date: new Date(`${DAY}T00:00:00Z`),
        barberId: null,
        reason: null,
      },
    ]
    expect((await book("10:00", ["corte"], "luiz")).success).toBe(false)
    expect((await book("10:00", ["corte"], "th")).success).toBe(false)
  })

  it("dia bloqueado não mostra o motivo ao cliente", async () => {
    state.blockedDates = [
      {
        id: "viagem",
        date: new Date(`${DAY}T00:00:00Z`),
        barberId: "luiz",
        reason: "Viagem pessoal",
      },
    ]
    const result = await book("10:00")
    expect(result).toEqual({
      success: false,
      code: "SLOT_UNAVAILABLE",
      message: "Dia indisponível",
    })
    expect(JSON.stringify(result)).not.toContain("Viagem")
  })

  it("fechamento: 30 min às 19:45 passa do horário (fecha 20:00)", async () => {
    const result = await book("19:45")
    expect(result).toMatchObject({ success: false, code: "SLOT_UNAVAILABLE" })
  })
})

describe("createBooking: idas ao banco", () => {
  it("leituras de antes da transação numa rodada só, transação igual", async () => {
    expect(await book("10:00")).toMatchObject({ success: true })

    const outside = metrics.calls.filter((call) => !call.startsWith("tx:"))
    const inside = metrics.calls.filter((call) => call.startsWith("tx:"))

    // Antes desta mudança: as mesmas 8 idas em 5 rodadas sequenciais
    // (barbeiro → dia bloqueado → serviços → agenda → pré-checagem). O
    // horário especial soma uma ida à leitura da agenda e uma à
    // pré-checagem, dentro das mesmas duas rodadas.
    expect(outside).toHaveLength(10)
    expect(metrics.rounds).toBe(2)

    // Travas, limite, trava da agenda, checagem final e gravação, nessa
    // ordem. Visitante sem link no aparelho: nada a contar (o telefone não
    // conta para visitante), então a contagem não vai ao banco.
    expect(metrics.transactions).toBe(1)
    expect(inside).toEqual([
      "tx:$executeRaw",
      "tx:$executeRaw",
      "tx:booking.findMany",
      "tx:timeBlock.findMany",
      "tx:specialHours.findMany",
      "tx:booking.create",
    ])
  })

  it("visitante com link no aparelho: a contagem entra depois da trava", async () => {
    const result = await createBooking({
      serviceIds: ["corte"],
      barberId: "luiz",
      date: barbershopDateTime(DAY, "10:00"),
      guestName: "Cliente Teste",
      phone: "11912345678",
      deviceTokens: ["t".repeat(43)],
    })
    expect(result).toMatchObject({ success: true })
    const inside = metrics.calls.filter((call) => call.startsWith("tx:"))
    expect(inside.slice(0, 3)).toEqual([
      "tx:$executeRaw",
      "tx:booking.count",
      "tx:$executeRaw",
    ])
  })
})

describe("createBooking: link privado (accessToken)", () => {
  it("gera um token novo por agendamento, grava e devolve só a quem criou", async () => {
    // Telefones diferentes: o visitante tem limite de 1 agendamento.
    const first = await book("10:00")
    const second = await book("11:00", ["corte"], "luiz", "11988887777")
    if (!first.success || !second.success) throw new Error("devia agendar")

    expect(first.accessToken).toMatch(BOOKING_TOKEN_PATTERN)
    expect(second.accessToken).toMatch(BOOKING_TOKEN_PATTERN)
    expect(first.accessToken).not.toBe(second.accessToken)
    // O mesmo valor da resposta é o que ficou no banco.
    expect(state.bookings.map((b) => b.accessToken)).toEqual([
      first.accessToken,
      second.accessToken,
    ])
    // A resposta é só isso: nada de id, telefone ou outros dados.
    expect(Object.keys(first).sort()).toEqual(["accessToken", "success"])
  })

  it("recusa não devolve token nem grava", async () => {
    state.bookings = [
      {
        id: "outro",
        barberId: "luiz",
        date: barbershopDateTime(DAY, "10:00"),
        durationMinutes: 30,
        status: "CONFIRMADO",
        guestPhone: "11999990000",
        accessToken: "x".repeat(43),
      },
    ]
    const result = await book("10:00")
    expect(result).toMatchObject({ success: false, code: "SLOT_UNAVAILABLE" })
    expect(result).not.toHaveProperty("accessToken")
    expect(JSON.stringify(result)).not.toContain("x".repeat(43))
  })
})
