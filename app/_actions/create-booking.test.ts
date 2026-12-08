import { beforeEach, describe, expect, it, vi } from "vitest"
import { resetFakeDb, state, type FakeTimeBlock } from "../_test/fake-db"
import { barbershopDateTime } from "../_lib/timezone"

// `createBooking` de ponta a ponta, com o banco falso em memória: nada aqui
// toca o Postgres. Roda nos dois fusos (`npm test`).

vi.mock("server-only", () => ({}))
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

const book = (time: string, serviceIds = ["corte"], barberId = "luiz") =>
  createBooking({
    serviceIds,
    barberId,
    date: barbershopDateTime(DAY, time),
    guestName: "Cliente Teste",
    phone: "11912345678",
  })

beforeEach(() => {
  resetFakeDb()
  state.timeBlocks = [LUNCH]
})

describe("createBooking com almoço 12:00–13:00", () => {
  it("30 min às 11:30 passa (termina 12:00)", async () => {
    expect(await book("11:30")).toEqual({ success: true })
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
    expect(await book("13:00")).toEqual({ success: true })
  })

  it("a duração é a do servidor: 1h às 11:30 cruza o almoço", async () => {
    // O cliente nunca manda a duração; "progressiva" tem 60 min no banco.
    expect((await book("11:30", ["progressiva"])).success).toBe(false)
    expect((await book("11:00", ["progressiva"])).success).toBe(true)
  })

  it("bloqueio só de outro barbeiro não atrapalha", async () => {
    state.timeBlocks = [{ ...LUNCH, barberId: "th" }]
    expect((await book("12:00", ["corte"], "luiz")).success).toBe(true)
    expect((await book("12:00", ["corte"], "th")).success).toBe(false)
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
