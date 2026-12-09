import { describe, expect, it, vi } from "vitest"
import {
  BOOKING_TOKEN_PATTERN,
  canCancelBooking,
  isBookingAccessToken,
  isBookingLinkVisible,
  LINK_VISIBLE_DAYS_AFTER,
  maskPhoneTail,
} from "./booking-link"
import { CALENDAR_TOKEN_PATTERN, generateCalendarToken } from "./calendar-token"

vi.mock("server-only", () => ({}))
const { generateBookingAccessToken } = await import("./booking-token")

const NOW = new Date("2027-03-01T12:00:00Z")
const minutes = (n: number) => new Date(NOW.getTime() + n * 60_000)

describe("token do link privado", () => {
  it("tem 32 bytes aleatórios em base64url (43 caracteres)", () => {
    const token = generateBookingAccessToken()
    expect(token).toHaveLength(43)
    expect(token).toMatch(BOOKING_TOKEN_PATTERN)
    expect(Buffer.from(token, "base64url")).toHaveLength(32)
  })

  it("não se repete", () => {
    const tokens = new Set(
      Array.from({ length: 2000 }, () => generateBookingAccessToken()),
    )
    expect(tokens.size).toBe(2000)
  })

  it("o formato recusa o que não é token, inclusive o token do calendário", () => {
    expect(isBookingAccessToken(generateBookingAccessToken())).toBe(true)
    const calendar = generateCalendarToken()
    expect(CALENDAR_TOKEN_PATTERN.test(calendar)).toBe(true)
    expect(isBookingAccessToken(calendar)).toBe(false)
    for (const bad of [
      "",
      "a".repeat(42),
      "a".repeat(44),
      `${"a".repeat(42)}=`,
      `${"a".repeat(42)}/`,
      `${"a".repeat(42)}+`,
      `../${"a".repeat(40)}`,
      null,
      undefined,
      43,
      ["a".repeat(43)],
    ]) {
      expect(isBookingAccessToken(bad)).toBe(false)
    }
  })
})

describe("regras do link", () => {
  it("abre até 30 dias depois do fim do horário", () => {
    const day = 24 * 60
    expect(LINK_VISIBLE_DAYS_AFTER).toBe(30)
    expect(
      isBookingLinkVisible(
        { date: minutes(-30 * day + 1), durationMinutes: 30 },
        NOW,
      ),
    ).toBe(true)
    expect(
      isBookingLinkVisible(
        { date: minutes(-30 * day - 30), durationMinutes: 30 },
        NOW,
      ),
    ).toBe(false)
    expect(
      isBookingLinkVisible({ date: minutes(60), durationMinutes: 30 }, NOW),
    ).toBe(true)
  })

  it("cancela só CONFIRMADO e futuro", () => {
    expect(
      canCancelBooking({ status: "CONFIRMADO", date: minutes(1) }, NOW),
    ).toBe(true)
    expect(canCancelBooking({ status: "CONFIRMADO", date: NOW }, NOW)).toBe(
      false,
    )
    expect(
      canCancelBooking({ status: "CONFIRMADO", date: minutes(-5) }, NOW),
    ).toBe(false)
    expect(
      canCancelBooking({ status: "CANCELADO", date: minutes(60) }, NOW),
    ).toBe(false)
    expect(
      canCancelBooking({ status: "CONCLUIDO", date: minutes(60) }, NOW),
    ).toBe(false)
  })

  it("telefone sai só com os 4 últimos dígitos", () => {
    expect(maskPhoneTail("11912345678")).toBe("••••-5678")
    expect(maskPhoneTail("11912345678")).not.toContain("1191234")
    expect(maskPhoneTail(null)).toBeNull()
    expect(maskPhoneTail("12")).toBeNull()
  })
})
