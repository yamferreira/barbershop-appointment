import { describe, expect, it } from "vitest"
import {
  buildBookingPushPayload,
  formatPushDay,
  PUSH_NAME_MAX_LENGTH,
  PUSH_SERVICES_MAX_LENGTH,
  summarizeServices,
  truncateText,
} from "./booking-push"

// Os instantes são escritos com o offset de São Paulo (-03:00): o resultado
// tem de ser o mesmo com o processo em TZ=America/Sao_Paulo e em TZ=UTC
// (`npm test` roda os dois).

const booking = (
  overrides: Partial<Parameters<typeof buildBookingPushPayload>[1]> = {},
) => ({
  id: "5f0c9a3e-7b2d-4c1a-9e8f-a1b2c3d4e5f6",
  date: new Date("2026-12-24T19:30:00-03:00"),
  guestName: "Maria Souza",
  user: null,
  services: [{ service: { name: "Corte" } }, { service: { name: "Barba" } }],
  ...overrides,
})

describe("formatPushDay", () => {
  // 23:30 de quinta, 24/12, em São Paulo: em UTC já é sexta, 25/12.
  const lateNight = new Date("2026-12-24T23:30:00-03:00")

  it("hoje, mesmo quando em UTC já é o dia seguinte", () => {
    expect(
      formatPushDay(new Date("2026-12-24T23:50:00-03:00"), lateNight),
    ).toBe("hoje")
  })

  it("amanhã logo depois da meia-noite de São Paulo", () => {
    expect(
      formatPushDay(new Date("2026-12-25T00:10:00-03:00"), lateNight),
    ).toBe("amanhã")
  })

  it("de manhã cedo (em UTC ainda é ontem): hoje e amanhã certos", () => {
    const earlyMorning = new Date("2026-12-24T00:20:00-03:00")
    expect(
      formatPushDay(new Date("2026-12-24T09:00:00-03:00"), earlyMorning),
    ).toBe("hoje")
    expect(
      formatPushDay(new Date("2026-12-25T21:00:00-03:00"), earlyMorning),
    ).toBe("amanhã")
  })

  it("depois de amanhã: dia da semana e data", () => {
    expect(
      formatPushDay(new Date("2026-12-26T09:00:00-03:00"), lateNight),
    ).toBe("sábado 26/12")
    expect(
      formatPushDay(new Date("2027-01-04T21:00:00-03:00"), lateNight),
    ).toBe("segunda 04/01")
  })
})

describe("buildBookingPushPayload", () => {
  const now = new Date("2026-12-24T18:00:00-03:00")

  it("novo agendamento: título, corpo, tag e o dia no painel", () => {
    expect(buildBookingPushPayload("created", booking(), now)).toEqual({
      title: "Novo agendamento",
      body: "Maria Souza · Corte + Barba · hoje às 19:30",
      tag: "booking-5f0c9a3e-7b2d-4c1a-9e8f-a1b2c3d4e5f6",
      url: "/admin/agendamentos?data=2026-12-24&destaque=5f0c9a3e-7b2d-4c1a-9e8f-a1b2c3d4e5f6",
    })
  })

  it("cancelamento: mesmo corpo, título de cancelado e a mesma tag", () => {
    const payload = buildBookingPushPayload(
      "cancelled",
      booking({ date: new Date("2026-12-25T00:15:00-03:00") }),
      new Date("2026-12-24T23:40:00-03:00"),
    )
    expect(payload).toEqual({
      title: "Agendamento cancelado",
      body: "Maria Souza · Corte + Barba · amanhã às 00:15",
      tag: "booking-5f0c9a3e-7b2d-4c1a-9e8f-a1b2c3d4e5f6",
      url: "/admin/agendamentos?data=2026-12-25&destaque=5f0c9a3e-7b2d-4c1a-9e8f-a1b2c3d4e5f6",
    })
  })

  it("nome da conta do cliente vence o digitado; sem nome nenhum, o padrão", () => {
    expect(
      buildBookingPushPayload(
        "created",
        booking({
          guestName: null,
          user: { name: "João Lima", role: "CLIENTE" },
        }),
        now,
      ).body,
    ).toMatch(/^João Lima · /)
    expect(
      buildBookingPushPayload("created", booking({ guestName: null }), now)
        .body,
    ).toMatch(/^Cliente sem nome · /)
  })

  it("nunca leva telefone, link privado ou outro dado do agendamento", () => {
    const payload = buildBookingPushPayload(
      "created",
      {
        ...booking(),
        // Campos que existem no agendamento e não podem vazar para o aviso.
        guestPhone: "11987654321",
        accessToken: "tokenSecretoDoLinkPrivado_abcdefghijklmnopqrstu",
      } as Parameters<typeof buildBookingPushPayload>[1],
      now,
    )
    const text = JSON.stringify(payload)
    expect(Object.keys(payload).sort()).toEqual(["body", "tag", "title", "url"])
    expect(text).not.toContain("11987654321")
    expect(text).not.toContain("tokenSecreto")
    expect(text).not.toMatch(/\d{8,}|wa\.me|tel:|@/)
  })

  it("corta nome muito longo e resume serviços longos", () => {
    const payload = buildBookingPushPayload(
      "created",
      booking({
        guestName: "Maximiliano Alexandre de Albuquerque Figueiredo",
        services: [
          { service: { name: "Corte degradê com navalha" } },
          { service: { name: "Barba" } },
          { service: { name: "Sobrancelha" } },
        ],
      }),
      now,
    )
    const [name, services] = payload.body.split(" · ")
    expect(name).toBe("Maximiliano Alexandre d…")
    expect(name.length).toBeLessThanOrEqual(PUSH_NAME_MAX_LENGTH)
    expect(services).toBe("Corte degradê com navalha +2")
  })
})

describe("truncateText e summarizeServices", () => {
  it("junta espaços e corta com reticências", () => {
    expect(truncateText("  Ana \n  Paula  ", 20)).toBe("Ana Paula")
    expect(truncateText("abcdefghij", 5)).toBe("abcd…")
  })

  it("serviços: juntos quando cabem, senão o primeiro e quantos sobram", () => {
    expect(summarizeServices(["Corte", "Barba"])).toBe("Corte + Barba")
    expect(summarizeServices([])).toBe("Serviço")
    const long = summarizeServices([
      "Hidratação capilar profunda premium",
      "Barba",
    ])
    expect(long.endsWith(" +1")).toBe(true)
    expect(long.length).toBeLessThanOrEqual(PUSH_SERVICES_MAX_LENGTH)
    expect(
      summarizeServices(["Um serviço com um nome comprido demais para caber"]),
    ).toHaveLength(PUSH_SERVICES_MAX_LENGTH)
  })
})
