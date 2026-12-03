import { describe, expect, it } from "vitest"
import {
  calculateBookingTotals,
  getGroupingThresholdMinutes,
  type BookingTotalsService,
} from "./booking-totals"
import {
  DEFAULT_WEEKLY_HOURS,
  getDayHours,
  getOfferedStarts,
  type MinuteInterval,
  minutesToTime,
  type OfferSettings,
  START_GRANULARITY,
  timeToMinutes,
  validateSlot,
} from "./schedule-engine"

// Cenários do catálogo novo passando pelo motor de horários, com a grade de
// 30 min e o agrupamento inteligente ligados. Roda com TZ=America/Sao_Paulo e
// TZ=UTC: tudo aqui é em minutos do dia, sem relógio.

const catalog = {
  Corte: { durationMinutes: 30, price: 45, includedInOthers: false },
  Barba: { durationMinutes: 30, price: 35, includedInOthers: false },
  Cavanhaque: { durationMinutes: 20, price: 25, includedInOthers: false },
  Sobrancelha: { durationMinutes: 5, price: 10, includedInOthers: true },
  Relaxamento: { durationMinutes: 10, price: 30, includedInOthers: true },
  Progressiva: { durationMinutes: 40, price: 70, includedInOthers: false },
  Hidratação: { durationMinutes: 10, price: 20, includedInOthers: true },
} satisfies Record<string, BookingTotalsService>

type ServiceName = keyof typeof catalog

// Segunda-feira, 9:00 às 20:00 no horário padrão.
const hours = getDayHours(DEFAULT_WEEKLY_HOURS, "2026-12-07")
const settings: Pick<OfferSettings, "slotStepMinutes" | "smartGrouping"> = {
  slotStepMinutes: 30,
  smartGrouping: true,
}
const threshold = getGroupingThresholdMinutes(Object.values(catalog))

const m = (time: string) => {
  const minute = timeToMinutes(time)
  if (minute === null) throw new Error(`horário inválido no teste: ${time}`)
  return minute
}

const durationOf = (...names: ServiceName[]) =>
  calculateBookingTotals(names.map((name) => catalog[name])).durationMinutes

const offered = (durationMinutes: number, bookings: MinuteInterval[]) =>
  getOfferedStarts({
    hours,
    settings,
    durationMinutes,
    shortestServiceMinutes: threshold,
    bookings,
    blocks: [],
  })

const book = (start: string, durationMinutes: number): MinuteInterval => ({
  start: m(start),
  end: m(start) + durationMinutes,
})

const isFree = (
  start: string,
  durationMinutes: number,
  bookings: MinuteInterval[],
) =>
  validateSlot({
    hours,
    startMinute: m(start),
    durationMinutes,
    bookings,
    blocks: [],
  })

/** Todo início oferecido é múltiplo de 5 e não encosta em nenhum ocupado. */
const expectSoundOffer = (
  starts: number[],
  durationMinutes: number,
  bookings: MinuteInterval[],
) => {
  expect(starts.length).toBeGreaterThan(0)
  for (const start of starts) {
    expect(start % START_GRANULARITY).toBe(0)
    expect(
      validateSlot({
        hours,
        startMinute: start,
        durationMinutes,
        bookings,
        blocks: [],
      }),
    ).toEqual({ ok: true })
  }
}

describe("agenda com serviços de 5, 10 e 15 minutos", () => {
  it("o limite do agrupamento é o Cavanhaque (20 min), não a Sobrancelha", () => {
    expect(threshold).toBe(20)
  })

  it("Sobrancelha às 10:00 (5 min) e depois outro cliente às 10:30", () => {
    const sobrancelha = durationOf("Sobrancelha")
    expect(sobrancelha).toBe(5)

    // Dia vazio: a Sobrancelha sozinha é oferecida na grade de 30 min.
    const emptyDay = offered(sobrancelha, [])
    expectSoundOffer(emptyDay, sobrancelha, [])
    expect(emptyDay.map(minutesToTime)).toContain("10:00")

    const bookings = [book("10:00", sobrancelha)]
    const corte = durationOf("Corte")

    expect(isFree("10:30", corte, bookings)).toEqual({ ok: true })
    // 10:00 já está ocupado; 10:05 é o fim da Sobrancelha (encostar pode).
    expect(isFree("10:00", corte, bookings)).toEqual({
      ok: false,
      reason: "OVERLAPS_BOOKING",
    })
    expect(isFree("10:05", corte, bookings)).toEqual({ ok: true })

    const starts = offered(corte, bookings).map(minutesToTime)
    expectSoundOffer(offered(corte, bookings), corte, bookings)
    expect(starts).toContain("10:30")
    expect(starts).not.toContain("10:00")
  })

  it("Corte + Hidratação e Progressiva no mesmo dia", () => {
    const corteHidratacao = durationOf("Corte", "Hidratação")
    const progressiva = durationOf("Progressiva")
    expect(corteHidratacao).toBe(30)
    expect(progressiva).toBe(40)

    const bookings = [book("09:00", corteHidratacao)]
    const forProgressiva = offered(progressiva, bookings)
    expectSoundOffer(forProgressiva, progressiva, bookings)
    expect(forProgressiva.map(minutesToTime)).toContain("09:30")

    bookings.push(book("09:30", progressiva)) // até 10:10
    expect(isFree("10:00", durationOf("Corte"), bookings)).toEqual({
      ok: false,
      reason: "OVERLAPS_BOOKING",
    })

    const forCorte = offered(durationOf("Corte"), bookings)
    expectSoundOffer(forCorte, durationOf("Corte"), bookings)
    // Logo depois da Progressiva, e o próximo ponto da grade.
    expect(forCorte.map(minutesToTime)).toEqual(
      expect.arrayContaining(["10:10", "10:30"]),
    )
  })

  it("Sobrancelha + Relaxamento (15 min) entre dois agendamentos", () => {
    const duration = durationOf("Sobrancelha", "Relaxamento")
    expect(duration).toBe(15)

    // Buraco de 09:30 a 10:00 entre dois cortes.
    const bookings = [book("09:00", 30), book("10:00", 30)]
    const starts = offered(duration, bookings)
    expectSoundOffer(starts, duration, bookings)
    // 09:30 a 09:45 cabe; a sobra de 15 min é menor que o limite, mas o
    // agrupamento nunca esvazia um trecho, então o início mais cedo fica.
    expect(starts.map(minutesToTime)).toContain("09:30")
  })
})
