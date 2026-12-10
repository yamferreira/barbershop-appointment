import type { PublicSpecialHours } from "./special-hours"
import type { PublicTimeBlock } from "./time-blocks"
import { formatInBarbershopTz, getBarbershopDayKey } from "./timezone"

/**
 * Motor de horários: o que a tela oferece e o que o servidor aceita.
 *
 * Tudo aqui trabalha com MINUTOS DESDE A MEIA-NOITE de um dia da barbearia
 * ("yyyy-MM-dd" em São Paulo), nunca com o relógio de quem executa. O fuso só
 * aparece na conversão de instante para minuto (`toDayIntervals`,
 * `getNotBeforeMinute`), que passa pelo helper central de `timezone.ts`. Por
 * isso as mesmas funções rodam no navegador e no servidor (Vercel, em UTC) e
 * dão o mesmo resultado.
 *
 * Sem Prisma e sem `server-only` de propósito: o booking-flow importa isto.
 */

export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6

export const SLOT_STEPS = [15, 30, 60] as const
export type SlotStep = (typeof SLOT_STEPS)[number]

export const MIN_NOTICE_OPTIONS = [0, 30, 60, 120] as const
export type MinNotice = (typeof MIN_NOTICE_OPTIONS)[number]

/** Granularidade dos horários de abertura e fechamento, em minutos. */
export const HOURS_GRANULARITY = 15

/** Todo início de agendamento cai em múltiplo disto. */
export const START_GRANULARITY = 5

export const MINUTES_PER_DAY = 24 * 60

export interface DayHours {
  weekday: Weekday
  isOpen: boolean
  /** Minutos desde 00:00 em São Paulo (540 = 9:00). */
  openMinute: number
  /** Exclusivo: o último agendamento termina no máximo aqui. */
  closeMinute: number
}

/** Os sete dias, de domingo (0) a sábado (6). */
export type WeeklyHours = readonly DayHours[]

/** Ajustes que só mudam a oferta da tela: o servidor não os confere. */
export interface OfferSettings {
  slotStepMinutes: SlotStep
  smartGrouping: boolean
  minNoticeMinutes: MinNotice
}

/** O que a tela do cliente recebe para montar os horários. Nada de texto. */
export interface PublicSchedule {
  weeklyHours: DayHours[]
  settings: OfferSettings
  /**
   * Bloqueios de horário ativos, ainda por vir: só minutos, dias e barbeiro,
   * sem o nome. Quem monta a oferta resolve o dia com `getBlockedIntervals`.
   */
  timeBlocks: PublicTimeBlock[]
  /**
   * Horários especiais que ainda não terminaram: só datas, minutos e
   * barbeiro, sem o nome. Quem monta a oferta resolve o dia com
   * `resolveDayHours`, que aplica a prioridade (dia bloqueado > especial >
   * semana).
   */
  specialHours: PublicSpecialHours[]
}

/** Intervalo ocupado [start, end), em minutos do dia. */
export interface MinuteInterval {
  start: number
  end: number
}

const DEFAULT_OPEN = 9 * 60
const DEFAULT_CLOSE = 20 * 60

/** Os mesmos valores que a migração `schedule_engine` insere. */
export const DEFAULT_WEEKLY_HOURS: WeeklyHours = (
  [0, 1, 2, 3, 4, 5, 6] as const
).map((weekday) => ({
  weekday,
  isOpen: weekday !== 0,
  openMinute: DEFAULT_OPEN,
  closeMinute: DEFAULT_CLOSE,
}))

export const DEFAULT_OFFER_SETTINGS: OfferSettings = {
  slotStepMinutes: 30,
  smartGrouping: true,
  minNoticeMinutes: 30,
}

export const isSlotStep = (value: unknown): value is SlotStep =>
  SLOT_STEPS.includes(value as SlotStep)

export const isMinNotice = (value: unknown): value is MinNotice =>
  MIN_NOTICE_OPTIONS.includes(value as MinNotice)

/**
 * Dia da semana de "yyyy-MM-dd", sem fuso nenhum: o dia do calendário é o
 * mesmo em qualquer lugar, então a conta é feita em UTC puro.
 */
export const weekdayFromDayKey = (dayKey: string): Weekday => {
  const [year, month, day] = dayKey.split("-").map(Number)
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay() as Weekday
}

/** Horário do dia. Dia que faltar na lista conta como fechado. */
export const getDayHours = (weekly: WeeklyHours, dayKey: string): DayHours => {
  const weekday = weekdayFromDayKey(dayKey)
  return (
    weekly.find((day) => day.weekday === weekday) ?? {
      weekday,
      isOpen: false,
      openMinute: DEFAULT_OPEN,
      closeMinute: DEFAULT_CLOSE,
    }
  )
}

/** Minuto do dia `dayKey` em que o instante cai, no relógio de São Paulo. */
const minuteOfDay = (date: Date, dayKey: string) => {
  const [hours, minutes] = formatInBarbershopTz(date, "HH:mm")
    .split(":")
    .map(Number)
  const key = getBarbershopDayKey(date)
  // Só dias vizinhos importam (um agendamento que começou na véspera, por
  // exemplo); a comparação de chaves "yyyy-MM-dd" é lexicográfica.
  const offset =
    key === dayKey ? 0 : key < dayKey ? -MINUTES_PER_DAY : MINUTES_PER_DAY
  return offset + hours * 60 + minutes
}

/** Agendamentos (ou bloqueios) do banco -> intervalos em minutos do dia. */
export const toDayIntervals = (
  items: readonly { date: Date; durationMinutes: number }[],
  dayKey: string,
): MinuteInterval[] =>
  items.map((item) => {
    const start = minuteOfDay(item.date, dayKey)
    return { start, end: start + item.durationMinutes }
  })

/**
 * A partir de que minuto `dayKey` ainda pode receber agendamento, dado o
 * momento `now` e a antecedência mínima.
 *
 * - dia futuro: sem restrição (`null`);
 * - dia passado: nenhum horário (`Infinity`);
 * - hoje: o minuto atual (truncado) mais a antecedência. Sem antecedência,
 *   o minuto seguinte, porque o servidor recusa o horário que já chegou.
 */
export const getNotBeforeMinute = (
  now: Date,
  dayKey: string,
  minNoticeMinutes: number,
): number | null => {
  const todayKey = getBarbershopDayKey(now)
  if (dayKey > todayKey) return null
  if (dayKey < todayKey) return Infinity
  const current = minuteOfDay(now, dayKey)
  return current + (minNoticeMinutes > 0 ? minNoticeMinutes : 1)
}

const overlaps = (a: MinuteInterval, b: MinuteInterval) =>
  a.start < b.end && a.end > b.start

export type SlotViolation =
  | "DAY_CLOSED"
  | "INVALID_DURATION"
  | "NOT_ON_5_MIN"
  | "BEFORE_OPENING"
  | "AFTER_CLOSING"
  | "OVERLAPS_BOOKING"
  | "OVERLAPS_BLOCK"

export type SlotValidation = { ok: true } | { ok: false; reason: SlotViolation }

/**
 * Regras de integridade, as únicas que o servidor confere: dia aberto,
 * duração positiva, início em múltiplo de 5, dentro do expediente e sem
 * sobrepor agendamento nem bloqueio. Grade, agrupamento e antecedência ficam
 * de fora de propósito: são só de oferta, e conferi-los no servidor recusaria
 * quem viu a tela um instante antes de ela mudar.
 *
 * Encostar não é sobrepor: terminar 09:45 e outro começar 09:45 pode.
 */
export const validateSlot = ({
  hours,
  startMinute,
  durationMinutes,
  bookings,
  blocks,
}: {
  hours: DayHours
  startMinute: number
  durationMinutes: number
  bookings: readonly MinuteInterval[]
  blocks: readonly MinuteInterval[]
}): SlotValidation => {
  if (!hours.isOpen) return { ok: false, reason: "DAY_CLOSED" }
  if (!Number.isInteger(durationMinutes) || durationMinutes <= 0) {
    return { ok: false, reason: "INVALID_DURATION" }
  }
  if (!Number.isInteger(startMinute) || startMinute % START_GRANULARITY !== 0) {
    return { ok: false, reason: "NOT_ON_5_MIN" }
  }
  if (startMinute < hours.openMinute) {
    return { ok: false, reason: "BEFORE_OPENING" }
  }
  const slot = { start: startMinute, end: startMinute + durationMinutes }
  if (slot.end > hours.closeMinute) {
    return { ok: false, reason: "AFTER_CLOSING" }
  }
  if (bookings.some((booking) => overlaps(slot, booking))) {
    return { ok: false, reason: "OVERLAPS_BOOKING" }
  }
  if (blocks.some((block) => overlaps(slot, block))) {
    return { ok: false, reason: "OVERLAPS_BLOCK" }
  }
  return { ok: true }
}

/**
 * Trechos livres do expediente, entre a abertura, os intervalos ocupados e o
 * fechamento. Ocupados que se sobrepõem ou ficam fora do expediente (sobra de
 * quando o horário era maior) são tratados juntos.
 */
const getFreeWindows = (
  hours: DayHours,
  busy: readonly MinuteInterval[],
): MinuteInterval[] => {
  const windows: MinuteInterval[] = []
  let cursor = hours.openMinute
  const sorted = [...busy].sort((a, b) => a.start - b.start || a.end - b.end)

  for (const interval of sorted) {
    if (interval.start > cursor) {
      const end = Math.min(interval.start, hours.closeMinute)
      if (end > cursor) windows.push({ start: cursor, end })
    }
    cursor = Math.max(cursor, interval.end)
    if (cursor >= hours.closeMinute) break
  }
  if (cursor < hours.closeMinute) {
    windows.push({ start: cursor, end: hours.closeMinute })
  }
  return windows
}

const ceilToMultiple = (value: number, step: number) =>
  Math.ceil(value / step) * step

/**
 * Inícios que a tela oferece, em minutos do dia, em ordem e sem repetição.
 *
 * Em cada trecho livre, os candidatos são o começo do trecho (a abertura ou o
 * fim de um agendamento ou bloqueio) e os pontos da grade. Fica o que cabe
 * inteiro no trecho e não é anterior a `notBeforeMinute`.
 *
 * Com o agrupamento ligado, sai o início que deixaria, antes ou depois dele,
 * uma sobra maior que zero e menor que o serviço ativo mais curto: um buraco
 * onde nenhum serviço cabe. A abertura e o fechamento contam como borda, igual
 * a um agendamento. Se isso esconderia todos os inícios de um trecho, o mais
 * cedo que cabe continua: o agrupamento arruma a agenda, não a esvazia.
 */
export const getOfferedStarts = ({
  hours,
  settings,
  durationMinutes,
  shortestServiceMinutes,
  bookings,
  blocks,
  notBeforeMinute,
}: {
  hours: DayHours
  settings: Pick<OfferSettings, "slotStepMinutes" | "smartGrouping">
  /** Soma dos serviços escolhidos. */
  durationMinutes: number
  /** Menor serviço ativo; 0 desliga o agrupamento. */
  shortestServiceMinutes: number
  /** Do barbeiro, no dia. */
  bookings: readonly MinuteInterval[]
  /** Faixas bloqueadas no dia (`getBlockedIntervals`), para o barbeiro. */
  blocks: readonly MinuteInterval[]
  /** "Agora" mais a antecedência, quando o dia é hoje. */
  notBeforeMinute?: number | null
}): number[] => {
  if (!hours.isOpen) return []
  if (!Number.isInteger(durationMinutes) || durationMinutes <= 0) return []

  const step = settings.slotStepMinutes
  const notBefore = notBeforeMinute ?? -Infinity
  const shortest = settings.smartGrouping ? shortestServiceMinutes : 0
  const isAwkwardGap = (gap: number) => gap > 0 && gap < shortest

  const offered: number[] = []

  for (const window of getFreeWindows(hours, [...bookings, ...blocks])) {
    const candidates = new Set<number>([window.start])
    for (
      let point = ceilToMultiple(window.start, step);
      point < window.end;
      point += step
    ) {
      candidates.add(point)
    }

    const fitting = [...candidates]
      .sort((a, b) => a - b)
      .filter(
        (start) =>
          start >= notBefore &&
          start + durationMinutes <= window.end &&
          validateSlot({
            hours,
            startMinute: start,
            durationMinutes,
            bookings,
            blocks,
          }).ok,
      )

    if (fitting.length === 0) continue

    const kept = fitting.filter(
      (start) =>
        !isAwkwardGap(start - window.start) &&
        !isAwkwardGap(window.end - (start + durationMinutes)),
    )

    offered.push(...(kept.length > 0 ? kept : [fitting[0]]))
  }

  return offered
}

const pad = (value: number) => String(value).padStart(2, "0")

/** 585 -> "09:45"; 1440 -> "24:00" (fechamento à meia-noite). */
export const minutesToTime = (minute: number) =>
  `${pad(Math.floor(minute / 60))}:${pad(minute % 60)}`

/** "09:45" -> 585. Formato inválido -> null. */
export const timeToMinutes = (time: string): number | null => {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time)
  if (!match) return null
  return Number(match[1]) * 60 + Number(match[2])
}
