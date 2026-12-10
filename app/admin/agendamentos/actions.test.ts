import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  resetFakeDb,
  state,
  type FakeBooking,
  type FakeTimeBlock,
} from "@/app/_test/fake-db"
import { barbershopDateTime } from "@/app/_lib/timezone"

// Ações do admin sobre agendamentos com o banco falso em memória: nada aqui
// toca o Postgres. Roda nos dois fusos (`npm test`).

const { requireBarbeiro } = vi.hoisted(() => ({
  requireBarbeiro: vi.fn(async () => ({ user: { role: "BARBEIRO" } })),
}))

vi.mock("server-only", () => ({}))
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }))
vi.mock("@/app/_lib/auth", () => ({ requireBarbeiro }))
vi.mock("@/app/_lib/prisma", async () => ({
  db: (await import("@/app/_test/fake-db")).fakeDb,
}))

const {
  getMonthBookingCounts,
  reopenBooking,
  rescheduleBooking,
  updateBookingStatus,
} = await import("./actions")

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
const statusOf = (id: string) => state.bookings.find((b) => b.id === id)?.status

/** Minuto cheio, `minutes` a partir de agora. */
const fromNow = (minutes: number) => {
  const date = new Date(Date.now() + minutes * 60_000)
  date.setUTCSeconds(0, 0)
  return date
}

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

describe("updateBookingStatus: concluir", () => {
  it("horário futuro é recusado, com mensagem, e nada muda", async () => {
    const result = await updateBookingStatus("b1", "CONCLUIDO")
    expect(result).toEqual({
      success: false,
      message:
        "Só dá para concluir a partir do horário do agendamento (01/03 às 10:00).",
    })
    expect(statusOf("b1")).toBe("CONFIRMADO")
  })

  it("horário que já passou conclui", async () => {
    state.bookings = [{ ...booking("p1", "10:00"), date: fromNow(-120) }]
    expect(await updateBookingStatus("p1", "CONCLUIDO")).toEqual({
      success: true,
    })
    expect(statusOf("p1")).toBe("CONCLUIDO")
  })

  it("horário de início que acabou de chegar conclui", async () => {
    const start = new Date(Date.now() - 1_000)
    state.bookings = [{ ...booking("p1", "10:00"), date: start }]
    expect(await updateBookingStatus("p1", "CONCLUIDO")).toEqual({
      success: true,
    })
  })

  it("cancelado ou concluído não muda por aqui", async () => {
    state.bookings = [
      { ...booking("c1", "10:00"), status: "CANCELADO", date: fromNow(-60) },
      { ...booking("d1", "11:00"), status: "CONCLUIDO", date: fromNow(-60) },
    ]
    expect(await updateBookingStatus("c1", "CONCLUIDO")).toEqual({
      success: false,
      message: "Este agendamento já foi cancelado.",
    })
    expect(await updateBookingStatus("d1", "CANCELADO")).toEqual({
      success: false,
      message: "Este agendamento já foi concluído.",
    })
    expect(statusOf("c1")).toBe("CANCELADO")
    expect(statusOf("d1")).toBe("CONCLUIDO")
  })

  it("cancelar um futuro continua valendo", async () => {
    expect(await updateBookingStatus("b1", "CANCELADO")).toEqual({
      success: true,
    })
    expect(statusOf("b1")).toBe("CANCELADO")
  })

  it("status fora dos dois permitidos é recusado", async () => {
    const result = await updateBookingStatus("b1", "CONFIRMADO" as never)
    expect(result).toEqual({ success: false, message: "Ação inválida." })
  })
})

describe("reopenBooking", () => {
  it("concluído volta para confirmado, na trava da agenda do dia", async () => {
    state.bookings = [{ ...booking("d1", "11:00", 90), status: "CONCLUIDO" }]
    expect(await reopenBooking("d1")).toEqual({ success: true })
    expect(statusOf("d1")).toBe("CONFIRMADO")
    expect(state.log).toContain("lock:barber-day")
  })

  it("recusa, com mensagem, se outro agendamento ativo ocupa o horário", async () => {
    // Dado antigo: um confirmado às 11:30 dentro dos 90 min do concluído.
    state.bookings = [
      { ...booking("d1", "11:00", 90), status: "CONCLUIDO" },
      booking("b2", "11:30"),
    ]
    expect(await reopenBooking("d1")).toEqual({
      success: false,
      message:
        "Não dá para reabrir: o horário já está ocupado por outro agendamento. Remarque ou cancele o outro antes.",
    })
    expect(statusOf("d1")).toBe("CONCLUIDO")
  })

  it("cancelado no mesmo horário não impede", async () => {
    state.bookings = [
      { ...booking("d1", "11:00", 90), status: "CONCLUIDO" },
      { ...booking("x1", "11:00", 90), status: "CANCELADO" },
    ]
    expect(await reopenBooking("d1")).toEqual({ success: true })
  })

  it("só concluído reabre", async () => {
    expect(await reopenBooking("b1")).toEqual({
      success: false,
      message: "Só um agendamento concluído pode ser reaberto.",
    })
    expect(await reopenBooking("nao-existe")).toEqual({
      success: false,
      message: "Agendamento não encontrado.",
    })
  })
})

describe("remarcar e o cenário relatado", () => {
  it("remarcar um confirmado continua funcionando", async () => {
    expect(await rescheduleBooking("b1", DAY, "15:00")).toEqual({
      success: true,
    })
    expect(dateOf("b1")).toEqual(barbershopDateTime(DAY, "15:00"))
  })

  it("concluído ou cancelado não é remarcado", async () => {
    state.bookings = [
      { ...booking("d1", "11:00"), status: "CONCLUIDO" },
      { ...booking("c1", "14:00"), status: "CANCELADO" },
    ]
    for (const id of ["d1", "c1"]) {
      expect(await rescheduleBooking(id, DAY, "15:00")).toEqual({
        success: false,
        message: "Só um agendamento confirmado pode ser remarcado.",
      })
    }
  })

  it("concluir futuro é recusado: o horário segue com um confirmado que tem ações", async () => {
    state.bookings = [
      booking("fut", "11:00", 90),
      booking("outro", "09:00", 60),
    ]
    await updateBookingStatus("fut", "CONCLUIDO")
    expect(statusOf("fut")).toBe("CONFIRMADO")
    // Cancelado o das 11:00, o outro vai para lá.
    expect(await updateBookingStatus("fut", "CANCELADO")).toEqual({
      success: true,
    })
    expect(await rescheduleBooking("outro", DAY, "11:00")).toEqual({
      success: true,
    })
  })

  it("concluído futuro já gravado: reabrir devolve as ações e libera remarcar", async () => {
    state.bookings = [
      { ...booking("fut", "11:00", 90), status: "CONCLUIDO" },
      booking("outro", "09:00", 60),
    ]
    // O relato: o horário fica preso pelo concluído, sem botão para soltá-lo.
    expect(await rescheduleBooking("outro", DAY, "11:00")).toMatchObject({
      success: false,
      message: "Esse horário conflita com outro agendamento. Escolha outro.",
    })
    expect(await reopenBooking("fut")).toEqual({ success: true })
    expect(await updateBookingStatus("fut", "CANCELADO")).toEqual({
      success: true,
    })
    expect(await rescheduleBooking("outro", DAY, "11:00")).toEqual({
      success: true,
    })
  })
})

describe("toda ação do admin exige barbeiro", () => {
  it("sem barbeiro, nenhuma grava nada", async () => {
    const redirectError = new Error("NEXT_REDIRECT")
    requireBarbeiro.mockImplementation(async () => {
      throw redirectError
    })
    state.bookings = [
      booking("b1", "10:00"),
      { ...booking("d1", "11:00"), status: "CONCLUIDO" },
    ]
    try {
      await expect(updateBookingStatus("b1", "CANCELADO")).rejects.toBe(
        redirectError,
      )
      await expect(reopenBooking("d1")).rejects.toBe(redirectError)
      await expect(rescheduleBooking("b1", DAY, "15:00")).rejects.toBe(
        redirectError,
      )
      await expect(getMonthBookingCounts({ from: DAY, to: DAY })).rejects.toBe(
        redirectError,
      )
    } finally {
      requireBarbeiro.mockImplementation(async () => ({
        user: { role: "BARBEIRO" },
      }))
    }
    expect(statusOf("b1")).toBe("CONFIRMADO")
    expect(statusOf("d1")).toBe("CONCLUIDO")
    expect(dateOf("b1")).toEqual(barbershopDateTime(DAY, "10:00"))
  })
})
