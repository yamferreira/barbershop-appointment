import { describe, expect, it } from "vitest"
import {
  type BookingTotalsService,
  calculateBookingTotals,
  getGroupingThresholdMinutes,
} from "./booking-totals"

// Roda com TZ=America/Sao_Paulo e com TZ=UTC (`npm test`). A regra não usa
// datas, então as duas rodadas têm de dar o mesmo resultado.

// O catálogo do Luiz.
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

const totalsOf = (...names: ServiceName[]) =>
  calculateBookingTotals(names.map((name) => catalog[name]))

describe("calculateBookingTotals", () => {
  it.each<[ServiceName[], number, number]>([
    [["Corte"], 30, 45],
    [["Corte", "Barba"], 60, 80],
    [["Corte", "Sobrancelha"], 30, 55],
    [["Corte", "Barba", "Cavanhaque"], 80, 105],
    [["Sobrancelha"], 5, 10],
    [["Relaxamento"], 10, 30],
    [["Hidratação"], 10, 20],
    [["Sobrancelha", "Relaxamento"], 15, 40],
    [["Progressiva"], 40, 70],
    [["Progressiva", "Hidratação"], 40, 90],
    [["Corte", "Hidratação", "Relaxamento"], 30, 95],
  ])("%j = %i min / R$ %i", (names, durationMinutes, totalPrice) => {
    expect(totalsOf(...names)).toEqual({ durationMinutes, totalPrice })
  })

  it("não depende da ordem em que os serviços foram escolhidos", () => {
    expect(totalsOf("Hidratação", "Relaxamento", "Corte")).toEqual(
      totalsOf("Corte", "Hidratação", "Relaxamento"),
    )
    expect(totalsOf("Relaxamento", "Sobrancelha")).toEqual(
      totalsOf("Sobrancelha", "Relaxamento"),
    )
  })

  it("todos os três serviços com a flag juntos somam entre si", () => {
    expect(totalsOf("Sobrancelha", "Relaxamento", "Hidratação")).toEqual({
      durationMinutes: 25,
      totalPrice: 60,
    })
  })

  it("seleção vazia dá zero", () => {
    expect(calculateBookingTotals([])).toEqual({
      durationMinutes: 0,
      totalPrice: 0,
    })
  })

  it("soma preços com centavos sem erro de ponto flutuante", () => {
    const totals = calculateBookingTotals([
      { durationMinutes: 10, price: 0.1, includedInOthers: false },
      { durationMinutes: 10, price: 0.2, includedInOthers: false },
      { durationMinutes: 10, price: 45.9, includedInOthers: true },
    ])
    expect(totals).toEqual({ durationMinutes: 20, totalPrice: 46.2 })
  })
})

describe("getGroupingThresholdMinutes", () => {
  it("usa o menor serviço que soma tempo, ignorando os que não somam", () => {
    // Cavanhaque (20) e não Sobrancelha (5).
    expect(getGroupingThresholdMinutes(Object.values(catalog))).toBe(20)
  })

  it("com todos os serviços sem somar tempo, usa o menor deles", () => {
    expect(
      getGroupingThresholdMinutes([
        catalog.Sobrancelha,
        catalog.Relaxamento,
        catalog.Hidratação,
      ]),
    ).toBe(5)
  })

  it("sem serviços, desliga o agrupamento", () => {
    expect(getGroupingThresholdMinutes([])).toBe(0)
  })
})
