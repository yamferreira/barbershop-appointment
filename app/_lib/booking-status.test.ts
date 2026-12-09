import { describe, expect, it } from "vitest"
import { canCompleteBooking } from "./booking-status"

const NOW = new Date("2026-12-23T14:00:00Z")
const minutes = (n: number) => new Date(NOW.getTime() + n * 60_000)

describe("canCompleteBooking", () => {
  it("só confirmado e a partir do horário de início", () => {
    expect(
      canCompleteBooking({ status: "CONFIRMADO", date: minutes(1) }, NOW),
    ).toBe(false)
    expect(canCompleteBooking({ status: "CONFIRMADO", date: NOW }, NOW)).toBe(
      true,
    )
    expect(
      canCompleteBooking({ status: "CONFIRMADO", date: minutes(-30) }, NOW),
    ).toBe(true)
    expect(
      canCompleteBooking({ status: "CONCLUIDO", date: minutes(-30) }, NOW),
    ).toBe(false)
    expect(
      canCompleteBooking({ status: "CANCELADO", date: minutes(-30) }, NOW),
    ).toBe(false)
  })
})
