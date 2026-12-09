import {
  type DayHours,
  MINUTES_PER_DAY,
  START_GRANULARITY,
  weekdayFromDayKey,
  getDayHours,
  type WeeklyHours,
} from "./schedule-engine"

/**
 * Horário especial por data: um período (um dia ou vários) em que a barbearia,
 * ou um barbeiro, abre num horário diferente do da semana ou fica fechada.
 *
 * Igual ao motor de horários e aos bloqueios de horário, tudo aqui é chave de
 * dia ("yyyy-MM-dd" em São Paulo) e minuto do dia, sem relógio de quem
 * executa. Quem tem um instante converte antes, pelo helper central de
 * `timezone.ts`. Por isso a mesma função roda no navegador (para montar o
 * calendário e os horários) e no servidor (para recusar), com o mesmo
 * resultado.
 *
 * Sem Prisma e sem `server-only` de propósito: o booking-flow importa isto.
 */

/**
 * O que a tela do cliente recebe de cada horário especial: datas, minutos e
 * barbeiro. Sem `name` de propósito: o nome é texto livre do barbeiro.
 */
export interface PublicSpecialHours {
  /** Nulo = barbearia inteira. */
  barberId: string | null
  /** Primeiro dia, "yyyy-MM-dd", inclusive. */
  startDate: string
  /** Último dia, "yyyy-MM-dd", inclusive. */
  endDate: string
  closed: boolean
  /** Minutos desde 00:00 em São Paulo; nulo quando `closed`. */
  openMinute: number | null
  /** Exclusivo, como em `DayHours`; nulo quando `closed`. */
  closeMinute: number | null
}

/** De onde saiu o horário de um dia, na ordem de prioridade. */
export type DayHoursSource = "BLOCKED_DAY" | "SPECIAL" | "WEEKLY"

export interface ResolvedDayHours<
  T extends PublicSpecialHours = PublicSpecialHours,
> {
  source: DayHoursSource
  hours: DayHours
  /** O horário especial que vale no dia, quando `source` é "SPECIAL". */
  special: T | null
}

/** Se o horário especial cobre o dia (o período é inclusivo nas duas pontas). */
export const specialHoursAppliesOn = (
  rule: Pick<PublicSpecialHours, "startDate" | "endDate">,
  dayKey: string,
) => rule.startDate <= dayKey && dayKey <= rule.endDate

/**
 * Da barbearia inteira, ou o do próprio barbeiro. Sem `barberId` (a visão
 * "Todos" do admin), só os da barbearia inteira: o de um barbeiro não diz
 * nada sobre os outros.
 */
export const specialHoursAppliesTo = (
  rule: Pick<PublicSpecialHours, "barberId">,
  barberId: string | undefined,
) => rule.barberId === null || rule.barberId === barberId

/**
 * Ordem entre dois horários especiais que valem no mesmo dia, para o mesmo
 * barbeiro. Negativo: `a` vence.
 *
 * 1. O do barbeiro vence o da barbearia inteira: é o mais específico (a
 *    barbearia fecha na véspera de Natal, mas um barbeiro faz plantão).
 * 2. No mesmo escopo, dois no mesmo dia não deveriam existir (a action
 *    recusa), mas a resposta continua determinística, sem depender da ordem
 *    em que o banco devolveu as linhas: o fechado vence o aberto (o mais
 *    restrito), depois o que começou mais tarde, o que termina mais cedo, a
 *    abertura mais tarde e o fechamento mais cedo.
 */
export const compareSpecialHours = (
  a: PublicSpecialHours,
  b: PublicSpecialHours,
) => {
  const scope = Number(b.barberId !== null) - Number(a.barberId !== null)
  if (scope !== 0) return scope
  const closed = Number(b.closed) - Number(a.closed)
  if (closed !== 0) return closed
  if (a.startDate !== b.startDate) return a.startDate > b.startDate ? -1 : 1
  if (a.endDate !== b.endDate) return a.endDate < b.endDate ? -1 : 1
  const open = (b.openMinute ?? 0) - (a.openMinute ?? 0)
  if (open !== 0) return open
  return (a.closeMinute ?? MINUTES_PER_DAY) - (b.closeMinute ?? MINUTES_PER_DAY)
}

/** O horário especial que vale no dia para o barbeiro, ou nulo. */
export const findSpecialHoursForDay = <T extends PublicSpecialHours>(
  rules: readonly T[],
  dayKey: string,
  barberId?: string,
): T | null =>
  rules
    .filter(
      (rule) =>
        specialHoursAppliesTo(rule, barberId) &&
        specialHoursAppliesOn(rule, dayKey),
    )
    .sort(compareSpecialHours)[0] ?? null

/**
 * O horário que vale num dia, para um barbeiro. A prioridade é uma só, e é
 * esta função que a aplica para todo mundo (calendário e horários do cliente,
 * `createBooking`, reagendamento do admin e os avisos do admin):
 *
 *   DIA BLOQUEADO > HORÁRIO ESPECIAL > HORÁRIO DA SEMANA
 *
 * - `dayBlocked`: há um bloqueio de dia inteiro (da barbearia ou do barbeiro)
 *   nessa data. Quem chama sabe, porque os bloqueios de dia vêm de outra
 *   consulta. O dia fica fechado, com ou sem horário especial.
 * - Senão, o horário especial que cobre o dia (`findSpecialHoursForDay`):
 *   fechado, ou aberto das `openMinute` às `closeMinute`. Ele vale até num
 *   dia em que a semana não abre (um domingo, por exemplo).
 * - Senão, o horário da semana (`getDayHours`).
 *
 * Bloqueio de horário (almoço), grade, agrupamento, antecedência e conflito
 * continuam valendo por cima do horário que sair daqui: são do motor.
 */
export const resolveDayHours = <T extends PublicSpecialHours>({
  weeklyHours,
  specialHours,
  dayKey,
  barberId,
  dayBlocked = false,
}: {
  weeklyHours: WeeklyHours
  specialHours: readonly T[]
  dayKey: string
  barberId?: string
  dayBlocked?: boolean
}): ResolvedDayHours<T> => {
  const weekly = getDayHours(weeklyHours, dayKey)

  if (dayBlocked) {
    return {
      source: "BLOCKED_DAY",
      hours: { ...weekly, isOpen: false },
      special: null,
    }
  }

  const special = findSpecialHoursForDay(specialHours, dayKey, barberId)
  if (special) {
    const isOpen =
      !special.closed &&
      special.openMinute !== null &&
      special.closeMinute !== null
    return {
      source: "SPECIAL",
      hours: {
        weekday: weekdayFromDayKey(dayKey),
        isOpen,
        // Fechado mantém os minutos da semana só para o tipo; ninguém os lê
        // com `isOpen` falso.
        openMinute: isOpen ? special.openMinute! : weekly.openMinute,
        closeMinute: isOpen ? special.closeMinute! : weekly.closeMinute,
      },
      special,
    }
  }

  return { source: "WEEKLY", hours: weekly, special: null }
}

/**
 * Se dois períodos têm algum dia em comum. Inclusivo: um que termina no dia
 * 24 e outro que começa no 24 se sobrepõem.
 */
export const periodsOverlap = (
  a: Pick<PublicSpecialHours, "startDate" | "endDate">,
  b: Pick<PublicSpecialHours, "startDate" | "endDate">,
) => a.startDate <= b.endDate && b.startDate <= a.endDate

/** Mesmo escopo: os dois da barbearia inteira, ou os dois do mesmo barbeiro. */
export const sameSpecialHoursScope = (
  a: Pick<PublicSpecialHours, "barberId">,
  b: Pick<PublicSpecialHours, "barberId">,
) => a.barberId === b.barberId

export type SpecialHoursInputError =
  | "INVALID_PERIOD"
  | "INVALID_KIND"
  | "INVALID_RANGE"
  | "NOT_ON_5_MIN"

/**
 * As regras dos CHECKs da migração, para o servidor recusar com mensagem
 * antes de o banco recusar com exceção. Não confere se as datas são válidas:
 * quem chama já passou por `isDayKey`.
 */
export const validateSpecialHoursRule = (
  rule: PublicSpecialHours,
): SpecialHoursInputError | null => {
  if (rule.endDate < rule.startDate) return "INVALID_PERIOD"
  if (rule.closed) {
    return rule.openMinute === null && rule.closeMinute === null
      ? null
      : "INVALID_KIND"
  }
  const { openMinute, closeMinute } = rule
  if (openMinute === null || closeMinute === null) return "INVALID_KIND"
  if (
    !Number.isInteger(openMinute) ||
    !Number.isInteger(closeMinute) ||
    openMinute < 0 ||
    closeMinute > MINUTES_PER_DAY ||
    openMinute >= closeMinute
  ) {
    return "INVALID_RANGE"
  }
  if (
    openMinute % START_GRANULARITY !== 0 ||
    closeMinute % START_GRANULARITY !== 0
  ) {
    return "NOT_ON_5_MIN"
  }
  return null
}

/** "2026-12-24" -> "24/12/2026". */
export const formatDayKeyBr = (dayKey: string) =>
  dayKey.split("-").reverse().join("/")

/** "24/12/2026" ou "20/12/2026 a 24/12/2026". */
export const formatSpecialPeriod = (
  rule: Pick<PublicSpecialHours, "startDate" | "endDate">,
) =>
  rule.startDate === rule.endDate
    ? formatDayKeyBr(rule.startDate)
    : `${formatDayKeyBr(rule.startDate)} a ${formatDayKeyBr(rule.endDate)}`

/**
 * Se o intervalo (minutos do dia) fica fora do horário: dia fechado, antes da
 * abertura ou depois do fechamento.
 */
export const isOutsideHours = (
  hours: Pick<DayHours, "isOpen" | "openMinute" | "closeMinute">,
  interval: { start: number; end: number },
) =>
  !hours.isOpen ||
  interval.start < hours.openMinute ||
  interval.end > hours.closeMinute

/** Bloqueio de dia inteiro como o admin recebe: o dia e o escopo. */
export interface BlockedDayRef {
  /** "yyyy-MM-dd" */
  date: string
  barberId: string | null
}

/**
 * Bloqueios de dia inteiro dentro do período que vencem o horário especial
 * (a prioridade é do dia bloqueado), para o aviso do admin. Bloqueio da
 * barbearia vence qualquer especial; o de um barbeiro vence o especial da
 * barbearia só para ele, e o especial dele.
 */
export const findOverridingBlockedDays = <T extends BlockedDayRef>(
  rule: Pick<PublicSpecialHours, "startDate" | "endDate" | "barberId">,
  blockedDays: readonly T[],
): T[] =>
  blockedDays
    .filter(
      (blocked) =>
        specialHoursAppliesOn(rule, blocked.date) &&
        (blocked.barberId === null ||
          rule.barberId === null ||
          blocked.barberId === rule.barberId),
    )
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
