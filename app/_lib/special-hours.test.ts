import { describe, expect, it } from "vitest"
import { DEFAULT_WEEKLY_HOURS, toDayIntervals } from "./schedule-engine"
import {
  compareSpecialHours,
  findOverridingBlockedDays,
  findSpecialHoursForDay,
  formatSpecialPeriod,
  isOutsideHours,
  periodsOverlap,
  type PublicSpecialHours,
  resolveDayHours,
  validateSpecialHoursRule,
} from "./special-hours"
import { barbershopDateTime, getBarbershopDayKey } from "./timezone"

// A regra pura do horário especial, sem banco e sem DOM. Roda nos dois fusos
// (`npm test`): nada aqui pode depender do relógio de quem executa.
//
// Dezembro de 2026: dom 20, seg 21, qui 24, sex 25, dom 27. O horário da
// semana é o padrão (seg a sáb, 9:00 às 20:00; domingo fechado).

const weeklyHours = DEFAULT_WEEKLY_HOURS

const rule = (extra: Partial<PublicSpecialHours> = {}): PublicSpecialHours => ({
  barberId: null,
  startDate: "2026-12-20",
  endDate: "2026-12-24",
  closed: false,
  openMinute: 9 * 60,
  closeMinute: 22 * 60,
  ...extra,
})

/** Dezembro estendido: 20 a 24/12, das 9:00 às 22:00. */
const december = rule()
/** Natal fechado. */
const christmas = rule({
  startDate: "2026-12-25",
  endDate: "2026-12-25",
  closed: true,
  openMinute: null,
  closeMinute: null,
})
/** Um domingo aberto, das 10:00 às 14:00. */
const sunday = rule({
  startDate: "2026-12-27",
  endDate: "2026-12-27",
  openMinute: 10 * 60,
  closeMinute: 14 * 60,
})

const resolve = (
  dayKey: string,
  extra: { barberId?: string; dayBlocked?: boolean } = {},
  specialHours: PublicSpecialHours[] = [december, christmas, sunday],
) => resolveDayHours({ weeklyHours, specialHours, dayKey, ...extra })

describe("resolveDayHours: prioridade", () => {
  it("sem horário especial, vale a semana", () => {
    expect(resolve("2026-12-18")).toMatchObject({
      source: "WEEKLY",
      hours: { isOpen: true, openMinute: 540, closeMinute: 1200 },
      special: null,
    })
    expect(resolve("2026-12-13").hours.isOpen).toBe(false) // domingo
  })

  it("domingo aberto por horário especial", () => {
    expect(resolve("2026-12-27")).toMatchObject({
      source: "SPECIAL",
      hours: { weekday: 0, isOpen: true, openMinute: 600, closeMinute: 840 },
      special: sunday,
    })
  })

  it("20 a 24/12 estendido até as 22:00, inclusive no domingo 20", () => {
    for (const day of ["20", "21", "22", "23", "24"]) {
      expect(resolve(`2026-12-${day}`)).toMatchObject({
        source: "SPECIAL",
        hours: { isOpen: true, openMinute: 540, closeMinute: 1320 },
      })
    }
  })

  it("primeiro e último dia do período valem; a véspera e o dia seguinte não", () => {
    expect(resolve("2026-12-19").source).toBe("WEEKLY")
    expect(resolve("2026-12-20").source).toBe("SPECIAL")
    expect(resolve("2026-12-24").source).toBe("SPECIAL")
    expect(resolve("2026-12-25").special).toBe(christmas)
    expect(resolve("2026-12-26")).toMatchObject({
      source: "WEEKLY",
      hours: { closeMinute: 1200 },
    })
  })

  it("dia fechado por horário especial, mesmo sendo dia útil", () => {
    expect(resolve("2026-12-25")).toMatchObject({
      source: "SPECIAL",
      hours: { isOpen: false },
    })
  })

  it("dia bloqueado vence o horário especial (aberto ou fechado)", () => {
    expect(resolve("2026-12-27", { dayBlocked: true })).toMatchObject({
      source: "BLOCKED_DAY",
      hours: { isOpen: false },
      special: null,
    })
    expect(resolve("2026-12-22", { dayBlocked: true }).hours.isOpen).toBe(false)
  })

  it("o do barbeiro vence o da barbearia no mesmo dia; os outros seguem o da barbearia", () => {
    const luizOff = rule({
      barberId: "luiz",
      startDate: "2026-12-22",
      endDate: "2026-12-22",
      closed: true,
      openMinute: null,
      closeMinute: null,
    })
    const specials = [december, luizOff]
    expect(
      resolve("2026-12-22", { barberId: "luiz" }, specials).hours.isOpen,
    ).toBe(false)
    expect(
      resolve("2026-12-22", { barberId: "th" }, specials).hours,
    ).toMatchObject({ isOpen: true, closeMinute: 1320 })
    // Sem barbeiro (visão "Todos"): só o da barbearia.
    expect(resolve("2026-12-22", {}, specials).special).toBe(december)
  })

  it("o de outro barbeiro não vale", () => {
    const thSunday = rule({ ...sunday, barberId: "th" })
    expect(
      resolve("2026-12-27", { barberId: "luiz" }, [thSunday]).hours.isOpen,
    ).toBe(false)
    expect(
      resolve("2026-12-27", { barberId: "th" }, [thSunday]).hours.isOpen,
    ).toBe(true)
  })
})

describe("resolveDayHours: virada do dia em São Paulo", () => {
  it("o dia sai do relógio de São Paulo, não do UTC", () => {
    // 24/12 às 21:30 em São Paulo já é 25/12 em UTC.
    const lateOn24 = barbershopDateTime("2026-12-24", "21:30")
    expect(lateOn24.toISOString()).toBe("2026-12-25T00:30:00.000Z")
    const dayKey = getBarbershopDayKey(lateOn24)
    expect(dayKey).toBe("2026-12-24")

    const { hours } = resolve(dayKey)
    const [interval] = toDayIntervals(
      [{ date: lateOn24, durationMinutes: 30 }],
      dayKey,
    )
    expect(interval).toEqual({ start: 1290, end: 1320 })
    expect(isOutsideHours(hours, interval)).toBe(false)
  })

  it("19/12 às 21:00 fica fora (a véspera do período fecha às 20:00)", () => {
    const at = barbershopDateTime("2026-12-19", "21:00")
    const dayKey = getBarbershopDayKey(at)
    const [interval] = toDayIntervals(
      [{ date: at, durationMinutes: 30 }],
      dayKey,
    )
    expect(isOutsideHours(resolve(dayKey).hours, interval)).toBe(true)
  })

  it("meia-noite de 25/12 em São Paulo já é Natal (fechado)", () => {
    const midnight = barbershopDateTime("2026-12-25", "00:00")
    expect(getBarbershopDayKey(midnight)).toBe("2026-12-25")
    expect(resolve(getBarbershopDayKey(midnight)).hours.isOpen).toBe(false)
  })
})

describe("findSpecialHoursForDay: resposta determinística", () => {
  const open = rule({ startDate: "2026-12-22", endDate: "2026-12-22" })
  const closed = rule({
    startDate: "2026-12-21",
    endDate: "2026-12-23",
    closed: true,
    openMinute: null,
    closeMinute: null,
  })

  it("não depende da ordem em que as linhas chegam", () => {
    const a = findSpecialHoursForDay([open, closed, december], "2026-12-22")
    const b = findSpecialHoursForDay([december, closed, open], "2026-12-22")
    expect(a).toBe(b)
    // No mesmo escopo, o fechado vence.
    expect(a).toBe(closed)
  })

  it("entre abertos do mesmo escopo, o que começou mais tarde vence", () => {
    expect(findSpecialHoursForDay([december, open], "2026-12-22")).toBe(open)
    expect(compareSpecialHours(open, december)).toBeLessThan(0)
  })
})

describe("periodsOverlap", () => {
  it("inclusivo nas pontas", () => {
    const a = { startDate: "2026-12-20", endDate: "2026-12-24" }
    expect(
      periodsOverlap(a, { startDate: "2026-12-24", endDate: "2026-12-26" }),
    ).toBe(true)
    expect(
      periodsOverlap(a, { startDate: "2026-12-25", endDate: "2026-12-26" }),
    ).toBe(false)
    expect(
      periodsOverlap(a, { startDate: "2026-12-01", endDate: "2026-12-31" }),
    ).toBe(true)
  })
})

describe("validateSpecialHoursRule: os CHECKs da migração", () => {
  it("aceita aberto e fechado bem formados", () => {
    expect(validateSpecialHoursRule(december)).toBeNull()
    expect(validateSpecialHoursRule(christmas)).toBeNull()
    expect(
      validateSpecialHoursRule(rule({ openMinute: 0, closeMinute: 1440 })),
    ).toBeNull()
  })

  it("recusa o que o banco recusaria", () => {
    expect(
      validateSpecialHoursRule(
        rule({ startDate: "2026-12-24", endDate: "2026-12-20" }),
      ),
    ).toBe("INVALID_PERIOD")
    expect(validateSpecialHoursRule(rule({ closed: true }))).toBe(
      "INVALID_KIND",
    )
    expect(validateSpecialHoursRule(rule({ closeMinute: null }))).toBe(
      "INVALID_KIND",
    )
    expect(
      validateSpecialHoursRule(rule({ openMinute: 600, closeMinute: 600 })),
    ).toBe("INVALID_RANGE")
    expect(validateSpecialHoursRule(rule({ closeMinute: 1445 }))).toBe(
      "INVALID_RANGE",
    )
    expect(validateSpecialHoursRule(rule({ openMinute: -5 }))).toBe(
      "INVALID_RANGE",
    )
    expect(validateSpecialHoursRule(rule({ openMinute: 542 }))).toBe(
      "NOT_ON_5_MIN",
    )
  })
})

describe("findOverridingBlockedDays: aviso de dia bloqueado", () => {
  const blocked = [
    { date: "2026-12-26", barberId: null },
    { date: "2026-12-23", barberId: "th" },
    { date: "2026-12-21", barberId: null },
    { date: "2026-12-22", barberId: "luiz" },
  ]

  it("especial da barbearia: qualquer bloqueio no período, em ordem", () => {
    expect(
      findOverridingBlockedDays(december, blocked).map((b) => b.date),
    ).toEqual(["2026-12-21", "2026-12-22", "2026-12-23"])
  })

  it("especial de um barbeiro: o da barbearia e o dele", () => {
    expect(
      findOverridingBlockedDays(rule({ barberId: "luiz" }), blocked).map(
        (b) => b.date,
      ),
    ).toEqual(["2026-12-21", "2026-12-22"])
  })
})

describe("formatSpecialPeriod", () => {
  it("um dia ou um período", () => {
    expect(formatSpecialPeriod(christmas)).toBe("25/12/2026")
    expect(formatSpecialPeriod(december)).toBe("20/12/2026 a 24/12/2026")
  })
})
