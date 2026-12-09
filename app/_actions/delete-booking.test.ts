import { beforeEach, describe, expect, it, vi } from "vitest"
import { type FakeBooking, resetFakeDb, state } from "../_test/fake-db"

// Cancelamento pela conta logada, com o banco falso em memória (nada aqui toca
// o Postgres). Mesma regra do link privado: `canCancelBooking`.

vi.mock("server-only", () => ({}))
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }))
vi.mock("../_lib/prisma", async () => ({
  db: (await import("../_test/fake-db")).fakeDb,
}))
let session: { user: { id: string } } | null = null
vi.mock("../_lib/auth-config", () => ({ auth: vi.fn(async () => session) }))

const { deleteBooking } = await import("./delete-booking")

const minutesFromNow = (minutes: number) =>
  new Date(Date.now() + minutes * 60_000)

const booking = (overrides: Partial<FakeBooking> = {}): FakeBooking => ({
  id: "b-1",
  barberId: "luiz",
  date: minutesFromNow(48 * 60),
  durationMinutes: 30,
  status: "CONFIRMADO",
  userId: "u1",
  ...overrides,
})

beforeEach(() => {
  resetFakeDb()
  session = { user: { id: "u1" } }
})

describe("deleteBooking", () => {
  it("futuro e CONFIRMADO vira CANCELADO, sem apagar", async () => {
    state.bookings = [booking()]
    expect(await deleteBooking("b-1")).toEqual({ success: true })
    expect(state.bookings).toHaveLength(1)
    expect(state.bookings[0].status).toBe("CANCELADO")
  })

  it("horário que já começou ou passou não cancela", async () => {
    for (const date of [minutesFromNow(0), minutesFromNow(-5)]) {
      state.bookings = [booking({ date })]
      expect(await deleteBooking("b-1")).toEqual({
        success: false,
        message:
          "Esse horário já passou e não pode mais ser cancelado. Fale com a barbearia.",
      })
      expect(state.bookings[0].status).toBe("CONFIRMADO")
    }
  })

  it("CANCELADO e CONCLUIDO mantêm as mensagens de antes", async () => {
    state.bookings = [booking({ status: "CANCELADO" })]
    expect(await deleteBooking("b-1")).toEqual({
      success: false,
      message: "Este agendamento já foi cancelado.",
    })

    // Concluído no passado: a mensagem é a do status, não a do horário.
    state.bookings = [
      booking({ status: "CONCLUIDO", date: minutesFromNow(-60) }),
    ]
    expect(await deleteBooking("b-1")).toEqual({
      success: false,
      message: "Este agendamento já foi concluído e não pode ser cancelado.",
    })
    expect(state.bookings[0].status).toBe("CONCLUIDO")
  })

  it("sem login ou de outra conta: nada muda", async () => {
    state.bookings = [booking()]

    session = null
    expect(await deleteBooking("b-1")).toMatchObject({ success: false })

    session = { user: { id: "u2" } }
    expect(await deleteBooking("b-1")).toEqual({
      success: false,
      message: "Agendamento não encontrado.",
    })
    expect(state.bookings[0].status).toBe("CONFIRMADO")
  })
})
