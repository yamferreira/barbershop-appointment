import { describe, expect, it } from "vitest"
import {
  DEFAULT_WEEKLY_HOURS,
  type DayHours,
  getDayHours,
  getNotBeforeMinute,
  getOfferedStarts,
  minutesToTime,
  type SlotStep,
  timeToMinutes,
  toDayIntervals,
  validateSlot,
} from "./schedule-engine"
import {
  formatWeekdays,
  getBlockedIntervals,
  getDayTimeBlocks,
  type PublicTimeBlock,
  timeBlockAppliesOn,
  validateTimeBlockRule,
} from "./time-blocks"
import { getBarbershopDayKey } from "./timezone"

// Roda duas vezes (`npm test`): TZ=America/Sao_Paulo e TZ=UTC. A regra é
// toda em chave de dia e minuto; os instantes daqui são literais em UTC, e o
// dia de São Paulo sai do helper central, então uma conta no fuso de quem
// executa quebraria uma das rodadas.

const m = (time: string) => {
  const minute = timeToMinutes(time)
  if (minute === null) throw new Error(`horário inválido no teste: ${time}`)
  return minute
}

const weekly = (
  start: string,
  end: string,
  weekdays: number[],
  extra: Partial<PublicTimeBlock> = {},
): PublicTimeBlock => ({
  barberId: null,
  startMinute: m(start),
  endMinute: end === "24:00" ? 1440 : m(end),
  date: null,
  weekdays,
  validFrom: null,
  validUntil: null,
  ...extra,
})

const single = (
  date: string,
  start: string,
  end: string,
  extra: Partial<PublicTimeBlock> = {},
): PublicTimeBlock => ({
  barberId: null,
  startMinute: m(start),
  endMinute: m(end),
  date,
  weekdays: [],
  validFrom: null,
  validUntil: null,
  ...extra,
})

/** "Almoço, 12:00–13:00, seg a sáb, todo dia". */
const LUNCH = weekly("12:00", "13:00", [1, 2, 3, 4, 5, 6])

// 2026-12-07 é segunda; 2026-12-06, domingo.
const MONDAY = "2026-12-07"
const SUNDAY = "2026-12-06"

const mondayHours: DayHours = getDayHours(DEFAULT_WEEKLY_HOURS, MONDAY)

const canBook = (
  start: string,
  duration: number,
  blocks: PublicTimeBlock[],
  dayKey = MONDAY,
  barberId?: string,
) =>
  validateSlot({
    hours: getDayHours(DEFAULT_WEEKLY_HOURS, dayKey),
    startMinute: m(start),
    durationMinutes: duration,
    bookings: [],
    blocks: getBlockedIntervals(blocks, dayKey, barberId),
  }).ok

const offer = ({
  blocks,
  dayKey = MONDAY,
  barberId,
  duration = 30,
  step = 15,
  grouping = false,
  shortest = 30,
  notBefore,
  hours,
}: {
  blocks: PublicTimeBlock[]
  dayKey?: string
  barberId?: string
  duration?: number
  step?: SlotStep
  grouping?: boolean
  shortest?: number
  notBefore?: number | null
  hours?: DayHours
}) =>
  getOfferedStarts({
    hours: hours ?? getDayHours(DEFAULT_WEEKLY_HOURS, dayKey),
    settings: { slotStepMinutes: step, smartGrouping: grouping },
    durationMinutes: duration,
    shortestServiceMinutes: shortest,
    bookings: [],
    blocks: getBlockedIntervals(blocks, dayKey, barberId),
    notBeforeMinute: notBefore,
  }).map(minutesToTime)

describe("almoço 12:00–13:00: regra de intervalo, não de instante", () => {
  it.each([
    ["11:30", 30, true], // termina 12:00: encostar não é sobrepor
    ["11:45", 30, false], // 11:45–12:15 entra no almoço
    ["12:00", 30, false],
    ["12:30", 30, false],
    ["13:00", 30, true], // começa quando o almoço acaba
    ["11:00", 60, true], // 11:00–12:00
    ["11:30", 60, false], // 11:30–12:30
  ])("%s com %i min: %s", (start, duration, expected) => {
    // Servidor (validateSlot)...
    expect(canBook(start, duration, [LUNCH])).toBe(expected)
    // ...e tela (getOfferedStarts, grade de 15 sem agrupamento), com a mesma
    // função de bloqueios: o que a tela oferece o servidor aceita.
    expect(offer({ blocks: [LUNCH], duration }).includes(start)).toBe(expected)
  })

  it("nenhum início oferecido sobrepõe o almoço", () => {
    for (const duration of [5, 10, 20, 30, 45, 60, 90]) {
      for (const start of offer({ blocks: [LUNCH], duration, step: 15 })) {
        const s = m(start)
        expect(s + duration <= m("12:00") || s >= m("13:00")).toBe(true)
      }
    }
  })

  it("o servidor diz que é o bloqueio que atrapalha", () => {
    expect(
      validateSlot({
        hours: mondayHours,
        startMinute: m("11:45"),
        durationMinutes: 30,
        bookings: [],
        blocks: getBlockedIntervals([LUNCH], MONDAY),
      }),
    ).toEqual({ ok: false, reason: "OVERLAPS_BLOCK" })
  })
})

describe("bloqueio avulso", () => {
  const dentist = single("2026-12-09", "15:00", "16:30")

  it("vale só no dia escolhido", () => {
    expect(timeBlockAppliesOn(dentist, "2026-12-09")).toBe(true)
    expect(timeBlockAppliesOn(dentist, "2026-12-08")).toBe(false)
    expect(timeBlockAppliesOn(dentist, "2026-12-16")).toBe(false)
  })

  it("tira a faixa só daquele dia", () => {
    expect(canBook("15:30", 30, [dentist], "2026-12-09")).toBe(false)
    expect(canBook("16:30", 30, [dentist], "2026-12-09")).toBe(true)
    expect(canBook("15:30", 30, [dentist], "2026-12-10")).toBe(true)
  })
})

describe("bloqueio repetido por dia da semana", () => {
  it("seg a sáb não vale no domingo", () => {
    expect(timeBlockAppliesOn(LUNCH, MONDAY)).toBe(true)
    expect(timeBlockAppliesOn(LUNCH, "2026-12-12")).toBe(true) // sábado
    expect(timeBlockAppliesOn(LUNCH, SUNDAY)).toBe(false)
  })

  it("domingo à noite em São Paulo já é segunda em UTC, e vale o domingo", () => {
    // 2026-12-06 23:30 em São Paulo = 2026-12-07 02:30 UTC.
    const sundayNight = new Date("2026-12-07T02:30:00.000Z")
    const dayKey = getBarbershopDayKey(sundayNight)
    expect(dayKey).toBe(SUNDAY)

    const sundayLate = weekly("23:00", "24:00", [0])
    const mondayLate = weekly("23:00", "24:00", [1])
    const [slot] = toDayIntervals(
      [{ date: sundayNight, durationMinutes: 30 }],
      dayKey,
    )
    expect(slot).toEqual({ start: m("23:30"), end: 1440 })

    expect(getBlockedIntervals([sundayLate, mondayLate], dayKey)).toEqual([
      { start: m("23:00"), end: 1440 },
    ])
  })

  it("segunda de madrugada em São Paulo cai na segunda, não no domingo", () => {
    // 2026-12-07 00:30 em São Paulo = 2026-12-07 03:30 UTC.
    const mondayDawn = new Date("2026-12-07T03:30:00.000Z")
    const dayKey = getBarbershopDayKey(mondayDawn)
    expect(dayKey).toBe(MONDAY)
    const sundayOnly = weekly("00:00", "01:00", [0])
    const mondayOnly = weekly("00:00", "01:00", [1])
    expect(getBlockedIntervals([sundayOnly], dayKey)).toEqual([])
    expect(getBlockedIntervals([mondayOnly], dayKey)).toEqual([
      { start: 0, end: 60 },
    ])
  })

  it("domingo também pode ser escolhido", () => {
    const sunday = weekly("10:00", "11:00", [0])
    const openSunday = { ...mondayHours, weekday: 0 as const }
    expect(
      offer({ blocks: [sunday], dayKey: SUNDAY, hours: openSunday }),
    ).not.toContain("10:00")
    expect(offer({ blocks: [sunday], dayKey: MONDAY })).toContain("10:00")
  })
})

describe("validade (data inicial e final, inclusive)", () => {
  const ranged = weekly("12:00", "13:00", [1, 2, 3, 4, 5, 6], {
    validFrom: "2026-12-07",
    validUntil: "2026-12-19",
  })

  it("vale do primeiro ao último dia, inclusive", () => {
    expect(timeBlockAppliesOn(ranged, "2026-12-05")).toBe(false) // sábado antes
    expect(timeBlockAppliesOn(ranged, "2026-12-07")).toBe(true) // primeiro dia
    expect(timeBlockAppliesOn(ranged, "2026-12-19")).toBe(true) // último (sábado)
    expect(timeBlockAppliesOn(ranged, "2026-12-21")).toBe(false) // segunda depois
  })

  it("só a data inicial: daí em diante", () => {
    const from = { ...LUNCH, validFrom: "2027-01-04" }
    expect(timeBlockAppliesOn(from, "2026-12-28")).toBe(false)
    expect(timeBlockAppliesOn(from, "2027-01-04")).toBe(true)
    expect(timeBlockAppliesOn(from, "2030-06-03")).toBe(true)
  })

  it("só a data final: até ela", () => {
    const until = { ...LUNCH, validUntil: "2026-12-31" }
    expect(timeBlockAppliesOn(until, "2026-12-31")).toBe(true)
    expect(timeBlockAppliesOn(until, "2027-01-01")).toBe(false)
  })
})

describe("vários bloqueios no mesmo dia e por barbeiro", () => {
  const coffee = weekly("10:00", "10:15", [1])
  const lunchLuiz = weekly("12:00", "13:00", [1], { barberId: "luiz" })
  const lunchTh = weekly("13:00", "14:00", [1], { barberId: "th" })

  it("junta os da barbearia com os do barbeiro, em ordem", () => {
    expect(
      getBlockedIntervals([lunchLuiz, coffee, lunchTh], MONDAY, "luiz"),
    ).toEqual([
      { start: m("10:00"), end: m("10:15") },
      { start: m("12:00"), end: m("13:00") },
    ])
    expect(
      getBlockedIntervals([lunchLuiz, coffee, lunchTh], MONDAY, "th"),
    ).toEqual([
      { start: m("10:00"), end: m("10:15") },
      { start: m("13:00"), end: m("14:00") },
    ])
  })

  it("sem barbeiro (visão Todos do admin), todos", () => {
    expect(getDayTimeBlocks([lunchTh, coffee, lunchLuiz], MONDAY)).toHaveLength(
      3,
    )
  })

  it("a oferta de cada barbeiro respeita os dois bloqueios dele", () => {
    const luiz = offer({
      blocks: [coffee, lunchLuiz, lunchTh],
      barberId: "luiz",
      step: 15,
    })
    expect(luiz).not.toContain("10:00")
    expect(luiz).toContain("10:15")
    expect(luiz).not.toContain("12:00")
    expect(luiz).toContain("13:00")

    const th = offer({
      blocks: [coffee, lunchLuiz, lunchTh],
      barberId: "th",
      step: 15,
    })
    expect(th).toContain("12:00")
    expect(th).not.toContain("13:00")
    expect(th).toContain("14:00")
  })

  it("bloqueios que se sobrepõem contam como uma faixa só", () => {
    const a = weekly("12:00", "12:45", [1])
    const b = weekly("12:30", "13:15", [1])
    const result = offer({ blocks: [a, b], step: 15 })
    expect(result).toContain("11:30")
    expect(result).not.toContain("12:45")
    expect(result).toContain("13:15")
  })
})

describe("agrupamento inteligente, antecedência e fechamento", () => {
  const shortLunch = weekly("12:00", "12:45", [1])

  it("o fim do bloqueio é oferecido como o fim de um agendamento", () => {
    const result = offer({
      blocks: [shortLunch],
      step: 30,
      grouping: true,
      shortest: 30,
    })
    expect(result).toContain("12:45")
    // 13:00 deixaria 15 min soltos depois do almoço: o agrupamento esconde.
    expect(result).not.toContain("13:00")
    expect(result).toContain("13:30")
  })

  it("antes do bloqueio, o agrupamento evita a sobra que nenhum serviço usa", () => {
    // Manhã livre de 9:00 ao almoço: a sobra depois do serviço é medida até
    // as 12:00, como se o almoço fosse um agendamento.
    const result = offer({
      blocks: [LUNCH],
      step: 15,
      grouping: true,
      shortest: 30,
      duration: 30,
    })
    expect(result).toContain("11:30") // termina 12:00, sem sobra
    expect(result).not.toContain("11:15") // sobraria 11:45-12:00
  })

  it("respeita a antecedência mínima depois do almoço", () => {
    // Hoje, 12:50 em São Paulo (15:50 UTC), antecedência de 30 min.
    const now = new Date("2026-12-07T15:50:00.000Z")
    const notBefore = getNotBeforeMinute(now, MONDAY, 30)
    expect(notBefore).toBe(m("13:20"))
    const result = offer({
      blocks: [LUNCH],
      step: 30,
      grouping: true,
      notBefore,
    })
    expect(result).not.toContain("13:00")
    expect(result[0]).toBe("13:30")
  })

  it("bloqueio encostado no fechamento: nada depois dele", () => {
    const lateBlock = weekly("19:30", "20:00", [1])
    const half = offer({ blocks: [lateBlock], step: 15 })
    expect(half).toContain("19:00")
    expect(half).not.toContain("19:15")
    expect(half).not.toContain("19:30")

    const hour = offer({ blocks: [lateBlock], step: 30, duration: 60 })
    expect(hour.at(-1)).toBe("18:30")
  })

  it("bloqueio fora do expediente não muda nada", () => {
    const night = weekly("21:00", "22:00", [1])
    expect(offer({ blocks: [night] })).toEqual(offer({ blocks: [] }))
  })
})

describe("validateTimeBlockRule (os CHECKs da migração)", () => {
  it("aceita o almoço e o avulso", () => {
    expect(validateTimeBlockRule(LUNCH)).toBeNull()
    expect(
      validateTimeBlockRule(single("2026-12-24", "12:00", "13:00")),
    ).toBeNull()
  })

  it("recusa fim antes do início, fora do dia ou fora da grade de 5", () => {
    expect(validateTimeBlockRule(weekly("13:00", "12:00", [1]))).toBe(
      "INVALID_RANGE",
    )
    expect(validateTimeBlockRule(weekly("12:00", "12:00", [1]))).toBe(
      "INVALID_RANGE",
    )
    expect(validateTimeBlockRule({ ...LUNCH, endMinute: 1445 })).toBe(
      "INVALID_RANGE",
    )
    expect(validateTimeBlockRule({ ...LUNCH, startMinute: 722 })).toBe(
      "NOT_ON_5_MIN",
    )
  })

  it("exige exatamente um tipo", () => {
    expect(validateTimeBlockRule({ ...LUNCH, weekdays: [] })).toBe(
      "INVALID_KIND",
    )
    expect(validateTimeBlockRule({ ...LUNCH, date: "2026-12-24" })).toBe(
      "INVALID_KIND",
    )
  })

  it("recusa dia da semana inválido e validade fora de ordem", () => {
    expect(validateTimeBlockRule({ ...LUNCH, weekdays: [7] })).toBe(
      "INVALID_WEEKDAYS",
    )
    expect(
      validateTimeBlockRule({
        ...LUNCH,
        validFrom: "2027-01-10",
        validUntil: "2027-01-01",
      }),
    ).toBe("INVALID_VALIDITY")
    expect(
      validateTimeBlockRule({
        ...single("2026-12-24", "12:00", "13:00"),
        validFrom: "2026-12-01",
      }),
    ).toBe("INVALID_VALIDITY")
  })
})

describe("formatWeekdays", () => {
  it.each([
    [[1, 2, 3, 4, 5, 6], "seg a sáb"],
    [[0, 1, 2, 3, 4, 5, 6], "todos os dias"],
    [[1, 3, 5], "seg, qua, sex"],
    [[6, 0], "sáb, dom"],
    [[1, 2, 3, 5, 6, 0], "seg a qua, sex a dom"],
  ])("%j -> %s", (days, expected) => {
    expect(formatWeekdays(days)).toBe(expected)
  })
})
