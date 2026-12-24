import { describe, expect, it } from "vitest"
import {
  bookingElementId,
  bookingHighlightUrl,
  findAgendaSection,
  isBookingId,
  parseHighlightParam,
  resolveHighlight,
} from "./booking-highlight"

const CONFIRMED = "5f0c9a3e-7b2d-4c1a-9e8f-a1b2c3d4e5f6"
const COMPLETED = "0b7e4d21-93ac-4f6e-8d10-2c4a6e8f0b1d"
const CANCELLED = "c3d9f0a1-6e2b-4b7c-a5d8-9f1e3c5a7b9d"
const ELSEWHERE = "e8a1c4f7-2b5d-4e9a-b3c6-d0f2a4c6e8b0"

const agenda = {
  confirmed: [
    { kind: "booking" as const, booking: { id: CONFIRMED } },
    { kind: "block" as const, block: { id: "almoco" } },
  ],
  completed: [{ id: COMPLETED }],
  cancelled: [{ id: CANCELLED }],
}

describe("parâmetro ?destaque=", () => {
  it("aceita só o formato de id de agendamento", () => {
    expect(parseHighlightParam(CONFIRMED)).toBe(CONFIRMED)
    expect(isBookingId(CONFIRMED.toUpperCase())).toBe(true)
  })

  it.each([
    ["vazio", ""],
    ["texto qualquer", "b1"],
    ["html", '<img src=x onerror="alert(1)">'],
    ["id com sobra", `${CONFIRMED}x`],
    ["id com espaço", ` ${CONFIRMED}`],
    ["id com quebra de linha", `${CONFIRMED}\n`],
    ["token do link", "wg97VDVKmIGvc6UEqUjSAFxz8ep0b9tcDPQc_oKh250"],
    ["caminho", "../../api/agendamento"],
  ])("id inválido é ignorado (%s)", (_name, value) => {
    expect(parseHighlightParam(value)).toBeUndefined()
    expect(resolveHighlight(agenda, value)).toEqual({ kind: "none" })
  })

  it("repetido na URL (lista) ou ausente: ignorado", () => {
    expect(parseHighlightParam([CONFIRMED, CANCELLED])).toBeUndefined()
    expect(parseHighlightParam(undefined)).toBeUndefined()
    expect(resolveHighlight(agenda, undefined)).toEqual({ kind: "none" })
  })
})

describe("bookingHighlightUrl", () => {
  it("dia e destaque, sempre em /admin/agendamentos", () => {
    expect(bookingHighlightUrl("2026-12-24", CONFIRMED)).toBe(
      `/admin/agendamentos?data=2026-12-24&destaque=${CONFIRMED}`,
    )
  })

  it("valor fora do formato não entra no endereço", () => {
    expect(bookingHighlightUrl("2026-12-24", "b1&x=1")).toBe(
      "/admin/agendamentos?data=2026-12-24",
    )
    expect(bookingHighlightUrl("ontem", CONFIRMED)).toBe(
      `/admin/agendamentos?destaque=${CONFIRMED}`,
    )
    for (const url of [
      bookingHighlightUrl("2026-12-24", "//evil.example/admin"),
      bookingHighlightUrl("https://evil.example", CONFIRMED),
    ]) {
      expect(url.startsWith("/admin/agendamentos")).toBe(true)
      expect(url).not.toContain("evil")
    }
  })
})

describe("destaque na agenda do dia", () => {
  it("acha o agendamento em qualquer status, no grupo certo", () => {
    expect(findAgendaSection(agenda, CONFIRMED)).toBe("confirmed")
    expect(findAgendaSection(agenda, COMPLETED)).toBe("completed")
    expect(findAgendaSection(agenda, CANCELLED)).toBe("cancelled")
  })

  it("cancelado: destaque no grupo de cancelados", () => {
    expect(resolveHighlight(agenda, CANCELLED)).toEqual({
      kind: "found",
      bookingId: CANCELLED,
      section: "cancelled",
    })
  })

  it("um bloqueio de horário nunca é alvo", () => {
    expect(findAgendaSection(agenda, "almoco")).toBeNull()
  })

  it("agendamento que não está no dia (remarcado ou removido): aviso, sem erro", () => {
    expect(resolveHighlight(agenda, ELSEWHERE)).toEqual({ kind: "missing" })
    expect(
      resolveHighlight(
        { confirmed: [], completed: [], cancelled: [] },
        ELSEWHERE,
      ),
    ).toEqual({ kind: "missing" })
  })

  it("o alvo da rolagem tem id próprio na página", () => {
    expect(bookingElementId(CANCELLED)).toBe(`agendamento-${CANCELLED}`)
  })
})
