import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import BookingPhone from "../_components/ui/booking-phone"
import { barberFeedEvent, type BarberFeedBooking } from "./barber-feed"
import { bookingClientName, NO_CLIENT_NAME } from "./booking-display"
import { maskPhoneTail } from "./booking-link"
import { buildCalendar } from "./ics"
import { formatOptionalPhone } from "./phone"

// Agendamento sem telefone (o barbeiro pode deixar vazio): nenhuma tela nem
// arquivo mostra "null", "undefined", traço ou texto no lugar.

const FORBIDDEN = /null|undefined|Sem telefone|Telefone: *(-|—|–)?\s*$/m

const EMPTY_PHONES = [null, undefined, "", "   ", "--"] as const

const feedBooking = (
  overrides: Partial<BarberFeedBooking> = {},
): BarberFeedBooking => ({
  id: "b-1",
  date: new Date("2099-03-02T13:00:00Z"),
  durationMinutes: 30,
  updatedAt: new Date("2099-03-01T10:00:00Z"),
  guestName: "Luiz Fernando Teste",
  guestPhone: null,
  user: { name: "Luiz Fernando Teste", role: "BARBEIRO" },
  services: [{ service: { name: "Corte" } }],
  ...overrides,
})

describe("formatOptionalPhone", () => {
  it.each(EMPTY_PHONES)("vazio (%j) vira null", (value) => {
    expect(formatOptionalPhone(value)).toBeNull()
  })

  it("número guardado sai com máscara", () => {
    expect(formatOptionalPhone("11912345678")).toBe("(11) 91234-5678")
  })
})

describe("BookingPhone (admin: tela do dia, avisos de bloqueio e horários)", () => {
  it.each(EMPTY_PHONES)("sem telefone (%j) não renderiza nada", (phone) => {
    const html = renderToStaticMarkup(
      createElement(BookingPhone, { phone: phone ?? null }),
    )
    expect(html).toBe("")
  })

  it("com telefone: ligação e WhatsApp", () => {
    const html = renderToStaticMarkup(
      createElement(BookingPhone, { phone: "11912345678" }),
    )
    expect(html).toContain('href="tel:+5511912345678"')
    expect(html).toContain('href="https://wa.me/5511912345678"')
  })
})

describe("página /agendamento/[token]", () => {
  it.each(EMPTY_PHONES)(
    "sem telefone (%j) não tem final mascarado",
    (value) => {
      expect(maskPhoneTail(value)).toBeNull()
    },
  )
})

describe("feed .ics do barbeiro", () => {
  it("sem telefone: evento sem DESCRIPTION e sem texto no lugar", () => {
    for (const guestPhone of [null, "", "  "]) {
      const event = barberFeedEvent(feedBooking({ guestPhone }))
      expect(event).not.toHaveProperty("description")
      const body = buildCalendar({ name: "Agenda", events: [event] })
      expect(body).toContain("SUMMARY:Corte · Luiz Fernando Teste")
      expect(body).not.toContain("DESCRIPTION")
      expect(body).not.toMatch(FORBIDDEN)
    }
  })

  it("com telefone: DESCRIPTION com o número formatado", () => {
    const body = buildCalendar({
      name: "Agenda",
      events: [barberFeedEvent(feedBooking({ guestPhone: "11912345678" }))],
    })
    expect(body).toContain("DESCRIPTION:Telefone: (11) 91234-5678")
  })

  it("nome digitado pelo barbeiro vence o da conta dele", () => {
    const event = barberFeedEvent(feedBooking({ guestName: "João" }))
    expect(event.summary).toBe("Corte · João")
  })
})

describe("bookingClientName", () => {
  it("CLIENTE: o nome da conta vence o digitado (como antes)", () => {
    expect(
      bookingClientName({
        guestName: "Digitado",
        user: { name: "Conta", role: "CLIENTE" },
      }),
    ).toBe("Conta")
  })

  it("BARBEIRO: o digitado vence; sem ele, o da conta", () => {
    const user = { name: "Luiz Conta", role: "BARBEIRO" }
    expect(bookingClientName({ guestName: "João", user })).toBe("João")
    expect(bookingClientName({ guestName: null, user })).toBe("Luiz Conta")
  })

  it("visitante: o digitado; sem nenhum, null (quem chama escolhe o texto)", () => {
    expect(bookingClientName({ guestName: "Maria", user: null })).toBe("Maria")
    expect(bookingClientName({ guestName: null, user: null })).toBeNull()
    expect(
      bookingClientName({ guestName: null, user: null }) ?? NO_CLIENT_NAME,
    ).toBe("Cliente sem nome")
  })
})
