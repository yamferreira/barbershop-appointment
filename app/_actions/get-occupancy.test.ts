import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { type FakeBooking, metrics, resetFakeDb, state } from "../_test/fake-db"
import { barbershopDateTime } from "../_lib/timezone"

// Action pública da ocupação, com o banco falso. Roda nos dois fusos.

vi.mock("server-only", () => ({}))
vi.mock("../_lib/prisma", async () => ({
  db: (await import("../_test/fake-db")).fakeDb,
}))

const { getOccupancy } = await import("./get-occupancy")

const booking = (
  id: string,
  day: string,
  time: string,
  status: FakeBooking["status"] = "CONFIRMADO",
): FakeBooking => ({
  id,
  barberId: "luiz",
  date: barbershopDateTime(day, time),
  durationMinutes: 30,
  status,
  guestName: "Fulano",
  guestPhone: "11912345678",
})

beforeEach(() => {
  resetFakeDb()
  // "Hoje" fixo em São Paulo: 07/12/2026, 10:00.
  vi.useFakeTimers({
    now: barbershopDateTime("2026-12-07", "10:00"),
    toFake: ["Date"],
  })
  state.bookings = [
    booking("a", "2026-12-07", "15:00"),
    booking("b", "2027-01-10", "09:00"),
    booking("c", "2027-01-10", "10:00", "CANCELADO"),
    // 23:30 do último dia da janela (exclusivo no dia seguinte): entra.
    booking("d", "2027-02-04", "23:30"),
    // Primeiro minuto depois da janela: fica de fora.
    booking("e", "2027-02-05", "00:00"),
  ]
})

afterEach(() => {
  vi.useRealTimers()
})

describe("getOccupancy", () => {
  it("uma chamada traz a janela inteira, sem dado pessoal", async () => {
    const result = await getOccupancy({ from: "2026-12-07", to: "2027-02-05" })
    expect(metrics.calls).toEqual(["booking.findMany"])
    expect(result?.from).toBe("2026-12-07")
    expect(result?.to).toBe("2027-02-05")
    expect(result?.bookings.map((b) => b.date)).toEqual([
      state.bookings[0].date,
      state.bookings[1].date,
      state.bookings[3].date,
    ])
    for (const item of result?.bookings ?? []) {
      expect(Object.keys(item).sort()).toEqual([
        "barberId",
        "date",
        "durationMinutes",
      ])
    }
  })

  it("começo no passado vira hoje", async () => {
    const result = await getOccupancy({ from: "2026-11-01", to: "2026-12-31" })
    expect(result?.from).toBe("2026-12-07")
  })

  it.each([
    ["sem parâmetro", undefined],
    ["data inexistente", { from: "2026-12-07", to: "2027-02-30" }],
    ["longa demais", { from: "2026-12-07", to: "2027-06-01" }],
    ["toda no passado", { from: "2026-10-01", to: "2026-11-01" }],
    ["invertida", { from: "2027-01-10", to: "2027-01-01" }],
  ])("janela inválida (%s) devolve null sem ir ao banco", async (_, range) => {
    expect(await getOccupancy(range)).toBeNull()
    expect(metrics.calls).toEqual([])
  })
})
