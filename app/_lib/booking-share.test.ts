import { describe, expect, it } from "vitest"
import {
  barbershopWhatsAppNumber,
  googleCalendarUrl,
  whatsAppBookingMessage,
  whatsAppBookingUrl,
} from "./booking-share"
import { buildCalendar } from "./ics"
import { barbershopDateTime } from "./timezone"

// Roda nos dois fusos (`npm test`): os horários precisam sair iguais.

/** 2027-03-01 é segunda-feira; 10:00 em São Paulo = 13:00 UTC. */
const booking = {
  date: barbershopDateTime("2027-03-01", "10:00"),
  durationMinutes: 45,
  serviceNames: "Corte + Barba",
  barbershopName: "Nobre Barbearia",
  address: "Rua de Teste, 123 - Centro",
  clientName: "Maria Teste",
}

describe("WhatsApp da barbearia", () => {
  it("normaliza para 55 + só dígitos", () => {
    expect(barbershopWhatsAppNumber(["(11) 91234-5678"])).toBe("5511912345678")
    expect(barbershopWhatsAppNumber(["+55 (11) 91234-5678"])).toBe(
      "5511912345678",
    )
    expect(barbershopWhatsAppNumber(["11 91234 5678"])).toBe("5511912345678")
  })

  it("prefere celular; sem celular, o primeiro telefone válido", () => {
    expect(
      barbershopWhatsAppNumber(["(11) 3456-7890", "(11) 98765-4321"]),
    ).toBe("5511987654321")
    expect(barbershopWhatsAppNumber(["(11) 3456-7890"])).toBe("551134567890")
  })

  it("sem número válido, null (o botão some)", () => {
    expect(barbershopWhatsAppNumber([])).toBeNull()
    expect(barbershopWhatsAppNumber(null)).toBeNull()
    expect(barbershopWhatsAppNumber(["", "abc", "1234"])).toBeNull()
  })

  it("mensagem pronta com nome, serviços, data e horário, e sem token", () => {
    const message = whatsAppBookingMessage(booking)
    expect(message).toContain("Nome: Maria Teste")
    expect(message).toContain("Serviços: Corte + Barba")
    expect(message).toContain("Data: segunda-feira, 01/03 às 10:00")

    const url = whatsAppBookingUrl("5511912345678", booking)
    expect(url.startsWith("https://wa.me/5511912345678?text=")).toBe(true)
    expect(decodeURIComponent(url.split("?text=")[1])).toBe(message)
    expect(url).not.toContain("agendamento/")
  })
})

describe("Google Agenda", () => {
  it("modelo com horário em UTC, duração e local, sem o link privado", () => {
    const url = new URL(googleCalendarUrl(booking))
    expect(url.origin + url.pathname).toBe(
      "https://calendar.google.com/calendar/render",
    )
    expect(url.searchParams.get("action")).toBe("TEMPLATE")
    expect(url.searchParams.get("text")).toBe("Nobre Barbearia — Corte + Barba")
    expect(url.searchParams.get("dates")).toBe(
      "20270301T130000Z/20270301T134500Z",
    )
    expect(url.searchParams.get("location")).toBe(booking.address)
    expect(url.searchParams.get("ctz")).toBe("America/Sao_Paulo")
    expect(url.toString()).not.toContain("agendamento%2F")
    expect(url.toString()).not.toContain("/agendamento/")
  })
})

describe(".ics do agendamento", () => {
  const ics = buildCalendar({
    prodId: "-//Nobre Barbearia//Agendamento//PT-BR",
    events: [
      {
        uid: "b1@nobre-barbearia",
        start: booking.date,
        end: new Date(booking.date.getTime() + 45 * 60_000),
        updatedAt: new Date("2027-02-01T10:00:00Z"),
        summary: "Nobre Barbearia — Corte + Barba",
        description: "Agendamento feito pelo site.",
        location: booking.address,
        alarmMinutesBefore: 60,
      },
    ],
  })
  const lines = ics.split("\r\n")

  it("10:00 de São Paulo com 45 min de duração", () => {
    expect(lines).toContain("DTSTART:20270301T130000Z")
    expect(lines).toContain("DTEND:20270301T134500Z")
  })

  it("título, local e lembrete 1 h antes", () => {
    expect(lines).toContain("SUMMARY:Nobre Barbearia — Corte + Barba")
    expect(lines).toContain("LOCATION:Rua de Teste\\, 123 - Centro")
    const alarm = lines.slice(lines.indexOf("BEGIN:VALARM"))
    expect(alarm.slice(0, 5)).toEqual([
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      "DESCRIPTION:Nobre Barbearia — Corte + Barba",
      "TRIGGER:-PT60M",
      "END:VALARM",
    ])
    expect(lines.indexOf("END:VALARM")).toBeLessThan(
      lines.indexOf("END:VEVENT"),
    )
  })

  it("arquivo avulso: sem nome de agenda nem intervalo de assinatura", () => {
    expect(ics).not.toContain("X-WR-CALNAME")
    expect(ics).not.toContain("REFRESH-INTERVAL")
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true)
  })

  it("o feed do barbeiro continua como era", () => {
    const feed = buildCalendar({ name: "Nobre Barbearia · Luiz", events: [] })
    expect(feed).toBe(
      [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//Nobre Barbearia//Agenda do barbeiro//PT-BR",
        "CALSCALE:GREGORIAN",
        "METHOD:PUBLISH",
        "X-WR-CALNAME:Nobre Barbearia · Luiz",
        "REFRESH-INTERVAL;VALUE=DURATION:PT1H",
        "X-PUBLISHED-TTL:PT1H",
        "END:VCALENDAR",
        "",
      ].join("\r\n"),
    )
  })
})
