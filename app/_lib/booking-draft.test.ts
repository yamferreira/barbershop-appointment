import { describe, expect, it } from "vitest"
import { BOOKING_DRAFT_MAX_AGE_MS, parseBookingDraft } from "./booking-draft"

// A escolha guardada durante o login: só volta se estiver no formato e no
// prazo. Qualquer coisa fora disso é ignorada (o fluxo começa do zero).

const NOW = 1_800_000_000_000

const draft = (overrides: Record<string, unknown> = {}) => ({
  serviceIds: ["corte", "barba"],
  dayKey: "2027-03-01",
  slot: { barberId: "luiz", time: "10:30" },
  savedAt: NOW - 60_000,
  ...overrides,
})

describe("parseBookingDraft", () => {
  it("volta serviços, dia e horário", () => {
    expect(parseBookingDraft(draft(), NOW)).toEqual({
      serviceIds: ["corte", "barba"],
      dayKey: "2027-03-01",
      slot: { barberId: "luiz", time: "10:30" },
    })
  })

  it("vencido ou com data no futuro: descartado", () => {
    expect(
      parseBookingDraft(
        draft({ savedAt: NOW - BOOKING_DRAFT_MAX_AGE_MS - 1 }),
        NOW,
      ),
    ).toBeNull()
    expect(parseBookingDraft(draft({ savedAt: NOW + 1 }), NOW)).toBeNull()
  })

  it("sem serviço, ou serviços fora do formato: descartado", () => {
    expect(parseBookingDraft(draft({ serviceIds: [] }), NOW)).toBeNull()
    expect(parseBookingDraft(draft({ serviceIds: [1, 2] }), NOW)).toBeNull()
    expect(parseBookingDraft(draft({ serviceIds: "corte" }), NOW)).toBeNull()
    expect(parseBookingDraft(null, NOW)).toBeNull()
    expect(parseBookingDraft("x", NOW)).toBeNull()
  })

  it("dia inválido: fica só com os serviços, sem horário", () => {
    expect(parseBookingDraft(draft({ dayKey: "2027-02-30" }), NOW)).toEqual({
      serviceIds: ["corte", "barba"],
    })
  })

  it("horário fora do formato: fica sem horário", () => {
    for (const slot of [
      { barberId: "luiz", time: "25:00" },
      { barberId: "", time: "10:00" },
      { time: "10:00" },
      "10:00",
    ]) {
      expect(parseBookingDraft(draft({ slot }), NOW)).toEqual({
        serviceIds: ["corte", "barba"],
        dayKey: "2027-03-01",
      })
    }
  })

  it("serviço repetido entra uma vez", () => {
    expect(
      parseBookingDraft(draft({ serviceIds: ["corte", "corte"] }), NOW)
        ?.serviceIds,
    ).toEqual(["corte"])
  })
})
