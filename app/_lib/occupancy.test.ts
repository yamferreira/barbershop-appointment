import { describe, expect, it } from "vitest"
import {
  addDaysToKey,
  coversDay,
  createLatestRequestGuard,
  findWindowForDay,
  MAX_OCCUPANCY_DAYS,
  type OccupancyWindow,
  occupancyForDay,
  validateOccupancyRange,
  windowForDay,
} from "./occupancy"
import { barbershopDateTime } from "./timezone"

// Regras puras da janela de ocupação. Roda nos dois fusos (`npm test`): as
// chaves de dia não podem depender do relógio de quem executa.

const TODAY = "2026-12-07"

describe("addDaysToKey", () => {
  it.each([
    ["2026-12-07", 60, "2027-02-05"],
    ["2027-01-31", 1, "2027-02-01"],
    ["2028-02-28", 1, "2028-02-29"],
    // Fim do horário de verão nos EUA/Europa e datas em que SP já mudou de
    // fuso no passado: a conta é por dia de calendário, sem hora.
    ["2027-03-13", 1, "2027-03-14"],
    ["2027-10-30", 2, "2027-11-01"],
  ])("%s + %i = %s", (key, days, expected) => {
    expect(addDaysToKey(key, days)).toBe(expected)
  })
})

describe("validateOccupancyRange", () => {
  it("aceita a janela do cliente (hoje até +60)", () => {
    expect(
      validateOccupancyRange({ from: TODAY, to: "2027-02-05" }, TODAY),
    ).toEqual({ ok: true, range: { from: TODAY, to: "2027-02-05" } })
  })

  it("puxa para hoje um começo no passado", () => {
    expect(
      validateOccupancyRange({ from: "2026-12-01", to: "2027-01-01" }, TODAY),
    ).toEqual({ ok: true, range: { from: TODAY, to: "2027-01-01" } })
  })

  it(`aceita até ${MAX_OCCUPANCY_DAYS} dias e recusa um a mais`, () => {
    const to = addDaysToKey(TODAY, MAX_OCCUPANCY_DAYS)
    expect(validateOccupancyRange({ from: TODAY, to }, TODAY).ok).toBe(true)
    expect(
      validateOccupancyRange({ from: TODAY, to: addDaysToKey(to, 1) }, TODAY)
        .ok,
    ).toBe(false)
  })

  it.each([
    ["nada", undefined],
    ["texto", "2026-12-07"],
    ["sem to", { from: TODAY }],
    ["data inexistente", { from: "2026-02-30", to: "2026-03-10" }],
    ["formato errado", { from: "07/12/2026", to: "2027-01-01" }],
    ["número", { from: 20261207, to: 20270101 }],
    ["vazia", { from: TODAY, to: TODAY }],
    ["invertida", { from: "2027-01-10", to: "2027-01-01" }],
    ["toda no passado", { from: "2026-11-01", to: "2026-12-01" }],
    ["termina hoje (exclusivo)", { from: "2026-11-20", to: TODAY }],
    [
      "longa demais, mesmo com começo no passado",
      { from: "2026-01-01", to: "2027-01-01" },
    ],
  ])("recusa %s", (_, range) => {
    expect(validateOccupancyRange(range, TODAY)).toEqual({ ok: false })
  })
})

describe("windowForDay", () => {
  it("hoje: de hoje até +60", () => {
    expect(windowForDay(TODAY, TODAY)).toEqual({
      from: TODAY,
      to: "2027-02-05",
    })
  })

  it("dia de outro mês: do dia 1 dele até +60, cobrindo o mês inteiro", () => {
    const range = windowForDay("2027-04-22", TODAY)
    expect(range).toEqual({ from: "2027-04-01", to: "2027-05-31" })
    expect(coversDay(range, "2027-04-30")).toBe(true)
  })

  it("a janela pedida sempre passa na validação do servidor", () => {
    for (const day of [
      "2026-12-07",
      "2026-12-31",
      "2027-02-28",
      "2027-06-15",
    ]) {
      expect(validateOccupancyRange(windowForDay(day, TODAY), TODAY).ok).toBe(
        true,
      )
    }
  })
})

describe("occupancyForDay", () => {
  const march: OccupancyWindow = {
    from: "2027-03-01",
    to: "2027-04-01",
    bookings: [
      {
        barberId: "luiz",
        date: barbershopDateTime("2027-03-01", "10:00"),
        durationMinutes: 30,
      },
      // 23:30 em São Paulo é dia seguinte em UTC: tem de ficar no dia 2.
      {
        barberId: "luiz",
        date: barbershopDateTime("2027-03-02", "23:30"),
        durationMinutes: 30,
      },
    ],
  }

  it("filtra pelo dia de São Paulo", () => {
    expect(occupancyForDay(march, "2027-03-01")).toHaveLength(1)
    expect(occupancyForDay(march, "2027-03-02")).toHaveLength(1)
    expect(occupancyForDay(march, "2027-03-03")).toEqual([])
  })

  it("dia fora da janela é null (carregando), não lista vazia (livre)", () => {
    expect(occupancyForDay(march, "2027-04-01")).toBeNull()
    expect(occupancyForDay(march, "2027-02-28")).toBeNull()
    expect(occupancyForDay(null, "2027-03-01")).toBeNull()
  })

  it("findWindowForDay acha a janela certa entre várias", () => {
    const april = { from: "2027-04-01", to: "2027-05-01", bookings: [] }
    expect(findWindowForDay([april, march], "2027-03-15")).toBe(march)
    expect(findWindowForDay([april, march], "2027-04-15")).toBe(april)
    expect(findWindowForDay([april, march], "2027-05-01")).toBeNull()
  })
})

describe("createLatestRequestGuard (respostas fora de ordem)", () => {
  it("descarta a resposta de um pedido que já foi superado", async () => {
    const guard = createLatestRequestGuard()
    const applied: string[] = []

    // Dois pedidos; o primeiro (março) responde DEPOIS do segundo (abril).
    const request = (label: string, delayMs: number) => {
      const id = guard.next()
      return new Promise<void>((resolve) =>
        setTimeout(() => {
          if (guard.isLatest(id)) applied.push(label)
          resolve()
        }, delayMs),
      )
    }
    await Promise.all([request("março", 30), request("abril", 5)])

    expect(applied).toEqual(["abril"])
  })

  it("cancel invalida o que está em voo", () => {
    const guard = createLatestRequestGuard()
    const id = guard.next()
    guard.cancel()
    expect(guard.isLatest(id)).toBe(false)
    expect(guard.isLatest(guard.next())).toBe(true)
  })
})
