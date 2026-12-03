import { describe, expect, it } from "vitest"
import {
  DEFAULT_WEEKLY_HOURS,
  type DayHours,
  getDayHours,
  getNotBeforeMinute,
  getOfferedStarts,
  type MinuteInterval,
  minutesToTime,
  type SlotStep,
  timeToMinutes,
  toDayIntervals,
  validateSlot,
  weekdayFromDayKey,
} from "./schedule-engine"

// Este arquivo roda duas vezes (`npm test`): com TZ=America/Sao_Paulo e com
// TZ=UTC. Os instantes abaixo são literais em UTC de propósito: se alguma
// conta usasse o fuso de quem executa, uma das duas rodadas falharia.

const m = (time: string) => {
  const minute = timeToMinutes(time)
  if (minute === null) throw new Error(`horário inválido no teste: ${time}`)
  return minute
}

const at = (start: string, end: string): MinuteInterval => ({
  start: m(start),
  end: m(end),
})

const open = (from = "09:00", to = "20:00"): DayHours => ({
  weekday: 2,
  isOpen: true,
  openMinute: m(from),
  closeMinute: m(to),
})

const offered = ({
  hours = open(),
  step = 30,
  grouping = true,
  duration = 30,
  shortest = 30,
  bookings = [],
  blocks = [],
  notBefore,
}: {
  hours?: DayHours
  step?: SlotStep
  grouping?: boolean
  duration?: number
  shortest?: number
  bookings?: MinuteInterval[]
  blocks?: MinuteInterval[]
  notBefore?: number | null
}) =>
  getOfferedStarts({
    hours,
    settings: { slotStepMinutes: step, smartGrouping: grouping },
    durationMinutes: duration,
    shortestServiceMinutes: shortest,
    bookings,
    blocks,
    notBeforeMinute: notBefore,
  }).map(minutesToTime)

describe("fuso de quem executa", () => {
  it("é o que o script pediu", () => {
    const expected = process.env.TZ
    if (!expected) return
    expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(expected)
  })
})

describe("getOfferedStarts", () => {
  it("agendamento de 45 min às 9:00: o próximo oferecido é 9:45", () => {
    const result = offered({ bookings: [at("09:00", "09:45")] })
    expect(result[0]).toBe("09:45")
    // 10:00 deixaria 15 min soltos depois das 9:45, menor que o serviço
    // mais curto (30): o agrupamento esconde.
    expect(result).not.toContain("10:00")
    expect(result.slice(0, 3)).toEqual(["09:45", "10:30", "11:00"])
  })

  it("agrupamento desligado mostra os pontos da grade e o fim do agendamento", () => {
    const result = offered({
      grouping: false,
      bookings: [at("09:00", "09:45")],
    })
    expect(result.slice(0, 3)).toEqual(["09:45", "10:00", "10:30"])
  })

  it("o último início é o que termina no fechamento", () => {
    const result = offered({ grouping: false, duration: 30 })
    expect(result.at(-1)).toBe("19:30")
    expect(result[0]).toBe("09:00")
  })

  it("não oferece início que passa do fechamento", () => {
    const result = offered({ grouping: false, duration: 45 })
    expect(result.at(-1)).toBe("19:00")
    expect(result).not.toContain("19:30")
  })

  it("a sobra contra o fechamento conta como sobra", () => {
    // 19:00 + 45 = 19:45, sobram 15 min antes das 20:00.
    const result = offered({ grouping: true, duration: 45, shortest: 30 })
    expect(result).not.toContain("19:00")
    expect(result.at(-1)).toBe("18:30")
  })

  it("a sobra contra a abertura conta como sobra", () => {
    // Abre 9:00, grade de 15: começar 9:15 deixaria 15 min antes.
    const result = offered({ step: 15, duration: 30, shortest: 30 })
    expect(result.slice(0, 3)).toEqual(["09:00", "09:30", "09:45"])
  })

  it("grade de 15", () => {
    const result = offered({
      hours: open("09:00", "10:00"),
      step: 15,
      grouping: false,
    })
    expect(result).toEqual(["09:00", "09:15", "09:30"])
  })

  it("grade de 60", () => {
    const result = offered({
      hours: open("09:00", "12:00"),
      step: 60,
      grouping: false,
    })
    expect(result).toEqual(["09:00", "10:00", "11:00"])
  })

  it("abertura fora da grade também é oferecida", () => {
    const result = offered({
      hours: open("09:15", "11:00"),
      step: 60,
      grouping: false,
    })
    expect(result).toEqual(["09:15", "10:00"])
  })

  it("dia fechado não oferece nada", () => {
    expect(offered({ hours: { ...open(), isOpen: false } })).toEqual([])
  })

  it("duração zero não oferece nada", () => {
    expect(offered({ duration: 0 })).toEqual([])
  })

  it("respeita a lista de bloqueios e oferece o fim de cada um", () => {
    const result = offered({
      grouping: false,
      blocks: [at("12:00", "12:45")],
    })
    expect(result).toContain("11:30")
    expect(result).not.toContain("12:00")
    expect(result).not.toContain("12:30")
    expect(result).toContain("12:45")
    expect(result).toContain("13:00")
  })

  it("agendamento e bloqueio contam juntos para o agrupamento", () => {
    const result = offered({
      grouping: true,
      shortest: 30,
      bookings: [at("11:00", "11:45")],
      blocks: [at("12:00", "13:00")],
    })
    // Entre 11:45 e 12:00 só cabem 15 min: nada ali. 13:00 volta.
    expect(result).not.toContain("11:45")
    expect(result).toContain("13:00")
  })

  it("o agrupamento nunca esvazia uma janela livre: fica o mais cedo que cabe", () => {
    // Janela 9:00-10:00 e serviço de 45: todo início deixa 15 min soltos.
    const result = offered({
      grouping: true,
      step: 15,
      duration: 45,
      shortest: 30,
      bookings: [at("10:00", "11:00")],
    })
    expect(result[0]).toBe("09:00")
    expect(result).not.toContain("09:15")
    expect(result[1]).toBe("11:00")
  })

  it("janela em que o serviço não cabe continua vazia", () => {
    const result = offered({
      grouping: true,
      duration: 60,
      bookings: [at("09:00", "09:30"), at("10:00", "20:00")],
    })
    expect(result).toEqual([])
  })

  it("agendamentos que se sobrepõem ou passam do expediente são tratados juntos", () => {
    const result = offered({
      grouping: false,
      bookings: [
        at("08:30", "09:30"),
        at("09:15", "10:00"),
        at("19:30", "20:30"),
      ],
    })
    expect(result[0]).toBe("10:00")
    expect(result.at(-1)).toBe("19:00")
  })

  it("antecedência: nada antes de notBeforeMinute", () => {
    const result = offered({ grouping: false, notBefore: m("10:40") })
    expect(result[0]).toBe("11:00")
  })

  it("antecedência infinita (dia passado) não oferece nada", () => {
    expect(offered({ notBefore: Infinity })).toEqual([])
  })
})

describe("getNotBeforeMinute", () => {
  // 2026-12-01T13:10:00Z = terça, 10:10 em São Paulo.
  const now = new Date("2026-12-01T13:10:00Z")

  it("hoje: agora mais a antecedência", () => {
    expect(getNotBeforeMinute(now, "2026-12-01", 30)).toBe(m("10:40"))
    expect(getNotBeforeMinute(now, "2026-12-01", 120)).toBe(m("12:10"))
  })

  it("sem antecedência: a partir do minuto seguinte", () => {
    expect(getNotBeforeMinute(now, "2026-12-01", 0)).toBe(m("10:11"))
  })

  it("dia futuro não restringe, dia passado bloqueia tudo", () => {
    expect(getNotBeforeMinute(now, "2026-12-02", 30)).toBeNull()
    expect(getNotBeforeMinute(now, "2026-11-30", 30)).toBe(Infinity)
  })

  it("23:30 em São Paulo ainda é o mesmo dia, mesmo já sendo amanhã em UTC", () => {
    const lateNight = new Date("2026-12-02T02:30:00Z")
    expect(getNotBeforeMinute(lateNight, "2026-12-01", 0)).toBe(m("23:31"))
    expect(getNotBeforeMinute(lateNight, "2026-12-02", 0)).toBeNull()
  })

  it("com a antecedência de 30, às 10:10 o primeiro oferecido é 11:00", () => {
    const notBefore = getNotBeforeMinute(now, "2026-12-01", 30)
    expect(offered({ grouping: false, notBefore })[0]).toBe("11:00")
  })
})

describe("validateSlot", () => {
  const base = {
    hours: open(),
    durationMinutes: 30,
    bookings: [at("10:00", "10:45")],
    blocks: [at("12:00", "13:00")],
  }
  const check = (time: string, overrides: Partial<typeof base> = {}) =>
    validateSlot({ ...base, ...overrides, startMinute: m(time) })

  it("aceita o que respeita a integridade, mesmo fora da grade", () => {
    expect(check("09:05")).toEqual({ ok: true })
  })

  it("encostar não é sobrepor", () => {
    expect(check("10:45")).toEqual({ ok: true })
    expect(check("09:30")).toEqual({ ok: true })
  })

  it("recusa cada regra quebrada", () => {
    expect(check("09:00", { hours: { ...open(), isOpen: false } })).toEqual({
      ok: false,
      reason: "DAY_CLOSED",
    })
    expect(check("09:00", { durationMinutes: 0 })).toEqual({
      ok: false,
      reason: "INVALID_DURATION",
    })
    expect(check("09:03")).toEqual({ ok: false, reason: "NOT_ON_5_MIN" })
    expect(check("08:30")).toEqual({ ok: false, reason: "BEFORE_OPENING" })
    expect(check("19:45")).toEqual({ ok: false, reason: "AFTER_CLOSING" })
    expect(check("10:30")).toEqual({ ok: false, reason: "OVERLAPS_BOOKING" })
    expect(check("11:45")).toEqual({ ok: false, reason: "OVERLAPS_BLOCK" })
  })
})

describe("conversões", () => {
  it("dia da semana sai da chave, sem fuso", () => {
    expect(weekdayFromDayKey("2026-11-29")).toBe(0) // domingo
    expect(weekdayFromDayKey("2026-12-05")).toBe(6) // sábado
    expect(getDayHours(DEFAULT_WEEKLY_HOURS, "2026-11-29").isOpen).toBe(false)
    expect(getDayHours(DEFAULT_WEEKLY_HOURS, "2026-12-05")).toMatchObject({
      isOpen: true,
      openMinute: m("09:00"),
      closeMinute: m("20:00"),
    })
  })

  it("instante do banco vira minuto do dia em São Paulo", () => {
    const intervals = toDayIntervals(
      [
        // 12:00Z = 9:00 em São Paulo.
        { date: new Date("2026-12-01T12:00:00Z"), durationMinutes: 45 },
        // 01:00Z do dia 2 = 22:00 do dia 1 em São Paulo.
        { date: new Date("2026-12-02T01:00:00Z"), durationMinutes: 30 },
      ],
      "2026-12-01",
    )
    expect(intervals).toEqual([at("09:00", "09:45"), at("22:00", "22:30")])
  })

  it("o exemplo de 9:00 com 45 min, montado a partir do instante", () => {
    const bookings = toDayIntervals(
      [{ date: new Date("2026-12-01T12:00:00Z"), durationMinutes: 45 }],
      "2026-12-01",
    )
    expect(offered({ bookings })[0]).toBe("09:45")
  })

  it("minutos e HH:mm", () => {
    expect(minutesToTime(585)).toBe("09:45")
    expect(minutesToTime(1440)).toBe("24:00")
    expect(timeToMinutes("09:45")).toBe(585)
    expect(timeToMinutes("9:45")).toBeNull()
    expect(timeToMinutes("24:00")).toBeNull()
  })
})
