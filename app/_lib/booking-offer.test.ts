import { describe, expect, it, vi } from "vitest"
import { computeDayOffer, singleFlight } from "./booking-offer"
import type { OccupancyWindow } from "./occupancy"
import {
  DEFAULT_OFFER_SETTINGS,
  DEFAULT_WEEKLY_HOURS,
  type PublicSchedule,
} from "./schedule-engine"
import { barbershopDateTime } from "./timezone"

// A oferta do dia no navegador, sem DOM. Roda nos dois fusos (`npm test`).

/** 2027-03-01 é segunda: aberto das 9:00 às 20:00 no horário padrão. */
const DAY = "2027-03-01"

const schedule: PublicSchedule = {
  weeklyHours: [...DEFAULT_WEEKLY_HOURS],
  // Grade de 30 min, sem agrupamento: a conta fica fácil de ler.
  settings: { ...DEFAULT_OFFER_SETTINGS, smartGrouping: false },
  timeBlocks: [],
  specialHours: [],
}

const barbers = [
  { id: "luiz", name: "Luiz" },
  { id: "th", name: "TH" },
]

const marchWithLuizAt10: OccupancyWindow = {
  from: "2027-03-01",
  to: "2027-04-01",
  bookings: [
    {
      barberId: "luiz",
      date: barbershopDateTime(DAY, "10:00"),
      durationMinutes: 30,
    },
  ],
}

const base = {
  dayKey: DAY,
  occupancy: marchWithLuizAt10,
  blockedDates: [],
  barbers,
  schedule,
  durationMinutes: 30,
  shortestServiceMinutes: 30,
  // Um mês antes: a antecedência não corta nada.
  now: new Date("2027-02-01T12:00:00Z"),
}

const timesOf = (
  offer: ReturnType<typeof computeDayOffer>,
  barberId: string,
) =>
  offer.status === "ready"
    ? offer.slots.find((slot) => slot.barber.id === barberId)?.times
    : undefined

describe("computeDayOffer", () => {
  it("com os dados do dia: o horário ocupado some só para o barbeiro dele", () => {
    const offer = computeDayOffer(base)
    expect(offer.status).toBe("ready")
    expect(timesOf(offer, "luiz")).not.toContain("10:00")
    expect(timesOf(offer, "luiz")).toContain("10:30")
    expect(timesOf(offer, "th")).toContain("10:00")
  })

  describe('sem os dados do dia: "carregando", nunca "tudo livre" (o pisca)', () => {
    it("ocupação carregada é de outro mês", () => {
      // Antes, a lista era montada com a ocupação que estivesse na memória:
      // a de outro dia não tem nada às 10:00 de 03/05, então tudo parecia
      // livre até a resposta chegar.
      expect(computeDayOffer({ ...base, dayKey: "2027-05-03" })).toEqual({
        status: "loading",
      })
    })

    it("nenhuma ocupação carregada ainda", () => {
      expect(computeDayOffer({ ...base, occupancy: null })).toEqual({
        status: "loading",
      })
    })

    it("dias bloqueados ainda não chegaram", () => {
      // Sem isso, o barbeiro de folga aparecia com horários por um instante.
      expect(computeDayOffer({ ...base, blockedDates: null })).toEqual({
        status: "loading",
      })
    })
  })

  it("dia bloqueado só para um barbeiro tira só os horários dele", () => {
    const offer = computeDayOffer({
      ...base,
      blockedDates: [{ date: new Date(`${DAY}T00:00:00Z`), barberId: "th" }],
    })
    const th = offer.status === "ready" ? offer.slots[1] : undefined
    expect(th).toMatchObject({ isBlocked: true, times: [] })
    expect(timesOf(offer, "luiz")?.length).toBeGreaterThan(0)
  })

  it("bloqueio de horário (almoço) continua valendo", () => {
    const offer = computeDayOffer({
      ...base,
      schedule: {
        ...schedule,
        timeBlocks: [
          {
            startMinute: 12 * 60,
            endMinute: 13 * 60,
            date: null,
            weekdays: [1, 2, 3, 4, 5, 6],
            validFrom: null,
            validUntil: null,
            barberId: null,
          },
        ],
      },
    })
    expect(timesOf(offer, "th")).toContain("11:30")
    expect(timesOf(offer, "th")).not.toContain("12:00")
    expect(timesOf(offer, "th")).not.toContain("12:30")
    expect(timesOf(offer, "th")).toContain("13:00")
  })

  it("antecedência mínima continua valendo (30 min)", () => {
    // 10:00 em São Paulo do próprio dia: nada antes de 10:30.
    const offer = computeDayOffer({
      ...base,
      now: barbershopDateTime(DAY, "10:00"),
    })
    expect(timesOf(offer, "th")?.[0]).toBe("10:30")
  })

  it("fechamento continua valendo: 1h não começa depois das 19:00", () => {
    const offer = computeDayOffer({ ...base, durationMinutes: 60 })
    expect(timesOf(offer, "th")?.at(-1)).toBe("19:00")
  })
})

describe("singleFlight (Confirmar)", () => {
  it("clique duplo gera uma chamada só", async () => {
    let finish: () => void = () => {}
    const createBooking = vi.fn(
      () => new Promise<void>((resolve) => (finish = resolve)),
    )
    const confirm = singleFlight(createBooking)

    const first = confirm()
    const second = confirm() // segundo clique, antes da resposta
    const third = confirm() // Enter
    expect(createBooking).toHaveBeenCalledTimes(1)
    expect(confirm.isRunning()).toBe(true)
    expect(await second).toBeUndefined()
    expect(await third).toBeUndefined()

    finish()
    await first
    expect(confirm.isRunning()).toBe(false)
  })

  it("depois de terminar, um novo clique envia de novo", async () => {
    const action = vi.fn(async () => "ok")
    const confirm = singleFlight(action)
    expect(await confirm()).toBe("ok")
    expect(await confirm()).toBe("ok")
    expect(action).toHaveBeenCalledTimes(2)
  })

  it("erro solta a trava (o botão volta ao normal)", async () => {
    const action = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error("rede"))
      .mockResolvedValueOnce("ok")
    const confirm = singleFlight(action)
    await expect(confirm()).rejects.toThrow("rede")
    expect(confirm.isRunning()).toBe(false)
    expect(await confirm()).toBe("ok")
  })
})
