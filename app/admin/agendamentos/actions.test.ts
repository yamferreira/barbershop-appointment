import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  resetFakeDb,
  state,
  type FakeBooking,
  type FakeTimeBlock,
} from "@/app/_test/fake-db"
import { barbershopDateTime } from "@/app/_lib/timezone"

// `rescheduleBooking` com o banco falso em memória: nada aqui toca o
// Postgres. Roda nos dois fusos (`npm test`).

const { requireBarbeiro } = vi.hoisted(() => ({
  requireBarbeiro: vi.fn(async () => ({ user: { role: "BARBEIRO" } })),
}))

vi.mock("server-only", () => ({}))
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }))
vi.mock("@/app/_lib/auth", () => ({ requireBarbeiro }))
vi.mock("@/app/_lib/prisma", async () => ({
  db: (await import("@/app/_test/fake-db")).fakeDb,
}))

const { rescheduleBooking } = await import("./actions")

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

const booking = (
  id: string,
  time: string,
  durationMinutes = 30,
): FakeBooking => ({
  id,
  barberId: "luiz",
  date: barbershopDateTime(DAY, time),
  durationMinutes,
  status: "CONFIRMADO",
})

const dateOf = (id: string) => state.bookings.find((b) => b.id === id)?.date

beforeEach(() => {
  resetFakeDb()
  requireBarbeiro.mockClear()
  state.timeBlocks = [LUNCH]
  state.bookings = [booking("b1", "10:00")]
})

describe("rescheduleBooking por cima de um bloqueio de horário", () => {
  it("sem confirmação: devolve 'precisa de confirmação' e não grava", async () => {
    const result = await rescheduleBooking("b1", DAY, "12:00")
    expect(result).toEqual({
      success: false,
      needsConfirmation: true,
      timeBlocks: [{ name: "Almoço", start: "12:00", end: "13:00" }],
    })
    expect(dateOf("b1")).toEqual(barbershopDateTime(DAY, "10:00"))
    expect(requireBarbeiro).toHaveBeenCalled()
  })

  it("com a flag de confirmação: grava", async () => {
    const result = await rescheduleBooking("b1", DAY, "12:00", true)
    expect(result).toEqual({ success: true })
    expect(dateOf("b1")).toEqual(barbershopDateTime(DAY, "12:00"))
  })

  it("encostar no almoço não pede confirmação", async () => {
    expect(await rescheduleBooking("b1", DAY, "11:30")).toEqual({
      success: true,
    })
    expect(await rescheduleBooking("b1", DAY, "13:00")).toEqual({
      success: true,
    })
  })

  it("a confirmação não libera conflito com outro agendamento", async () => {
    state.bookings.push(booking("b2", "12:00"))
    const result = await rescheduleBooking("b1", DAY, "12:00", true)
    expect(result.success).toBe(false)
    expect(result).not.toHaveProperty("needsConfirmation", true)
    expect(dateOf("b1")).toEqual(barbershopDateTime(DAY, "10:00"))
  })

  it("a confirmação não libera o fechamento", async () => {
    state.timeBlocks = [{ ...LUNCH, startMinute: 19 * 60, endMinute: 20 * 60 }]
    const result = await rescheduleBooking("b1", DAY, "19:45", true)
    expect(result).toMatchObject({ success: false })
    expect(result).not.toHaveProperty("needsConfirmation", true)
  })

  it("bloqueio que aparece só dentro da transação volta a pedir confirmação", async () => {
    state.timeBlocks = []
    state.timeBlocksOnlyInTx = [LUNCH]
    const result = await rescheduleBooking("b1", DAY, "12:00")
    expect(result).toMatchObject({ success: false, needsConfirmation: true })
    expect(dateOf("b1")).toEqual(barbershopDateTime(DAY, "10:00"))
    expect(state.log).not.toContain("booking.update")
  })
})
