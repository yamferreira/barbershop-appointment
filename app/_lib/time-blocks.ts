import {
  MINUTES_PER_DAY,
  type MinuteInterval,
  START_GRANULARITY,
  type Weekday,
  weekdayFromDayKey,
} from "./schedule-engine"

/**
 * Bloqueio de horário (almoço, por exemplo): a regra que diz em que dias e em
 * que faixa a agenda fica fechada.
 *
 * Igual ao motor de horários, tudo aqui é minuto do dia e chave de dia
 * ("yyyy-MM-dd" em São Paulo), sem relógio de quem executa: o dia da semana
 * sai da própria chave (`weekdayFromDayKey`, em UTC puro). Quem tem um
 * instante converte antes, pelo helper central de `timezone.ts`. Por isso a
 * mesma função roda no navegador (para esconder horários) e no servidor
 * (para recusar), com o mesmo resultado.
 *
 * Sem Prisma e sem `server-only` de propósito: o booking-flow importa isto.
 */

/**
 * O que a tela do cliente recebe de cada bloqueio ativo: os minutos, os dias
 * e o barbeiro. Sem `name` de propósito: o nome é texto livre do barbeiro.
 */
export interface PublicTimeBlock {
  /** Nulo = barbearia inteira. */
  barberId: string | null
  /** Minutos desde 00:00 em São Paulo. */
  startMinute: number
  /** Exclusivo: encostar no fim não é sobrepor. */
  endMinute: number
  /** Avulso: o dia, "yyyy-MM-dd". Nulo no repetido. */
  date: string | null
  /** Repetido: dias da semana (0 = domingo). Vazio no avulso. */
  weekdays: number[]
  /** Repetido: primeiro dia em que vale, inclusive. */
  validFrom: string | null
  /** Repetido: último dia em que vale, inclusive. */
  validUntil: string | null
}

/**
 * Bloqueio no caminho de um agendamento, para o aviso do admin (reagendar
 * por cima). Tem o nome: nunca vai para o cliente.
 */
export interface CollidingTimeBlock {
  name: string
  /** "12:00" */
  start: string
  /** "13:00" */
  end: string
}

/** Faixa bloqueada num dia, com o que mais quem chamou tiver passado junto. */
export type DayTimeBlock<T extends PublicTimeBlock = PublicTimeBlock> = T &
  MinuteInterval

/** Nome sugerido no formulário e usado quando o barbeiro deixa em branco. */
export const DEFAULT_TIME_BLOCK_NAME = "Almoço"

/** Se o bloqueio vale no dia `dayKey`. Não olha `active`: quem chama filtra. */
export const timeBlockAppliesOn = (
  block: PublicTimeBlock,
  dayKey: string,
): boolean => {
  if (block.date !== null) return block.date === dayKey
  if (block.validFrom !== null && dayKey < block.validFrom) return false
  if (block.validUntil !== null && dayKey > block.validUntil) return false
  return block.weekdays.includes(weekdayFromDayKey(dayKey))
}

/** Bloqueio da barbearia inteira, ou o do próprio barbeiro. */
export const timeBlockAppliesTo = (
  block: Pick<PublicTimeBlock, "barberId">,
  barberId: string | undefined,
) =>
  block.barberId === null || barberId === undefined
    ? true
    : block.barberId === barberId

/**
 * Bloqueios que valem no dia, com a faixa em minutos, em ordem de início.
 *
 * `barberId` restringe aos da barbearia inteira e aos desse barbeiro; sem
 * ele, todos (a visão "Todos" do admin).
 */
export const getDayTimeBlocks = <T extends PublicTimeBlock>(
  blocks: readonly T[],
  dayKey: string,
  barberId?: string,
): DayTimeBlock<T>[] =>
  blocks
    .filter(
      (block) =>
        timeBlockAppliesTo(block, barberId) &&
        timeBlockAppliesOn(block, dayKey),
    )
    .map((block) => ({
      ...block,
      start: block.startMinute,
      end: block.endMinute,
    }))
    .sort((a, b) => a.start - b.start || a.end - b.end)

/**
 * Só as faixas bloqueadas do dia, [início, fim), no formato que o motor de
 * horários recebe em `blocks`.
 */
export const getBlockedIntervals = (
  blocks: readonly PublicTimeBlock[],
  dayKey: string,
  barberId?: string,
): MinuteInterval[] =>
  getDayTimeBlocks(blocks, dayKey, barberId).map(({ start, end }) => ({
    start,
    end,
  }))

/** Mesma regra do motor: encostar não é sobrepor. */
export const intervalsOverlap = (a: MinuteInterval, b: MinuteInterval) =>
  a.start < b.end && a.end > b.start

/** Segunda primeiro, como a barbearia pensa a semana. */
export const WEEK_ORDER: readonly Weekday[] = [1, 2, 3, 4, 5, 6, 0]

const WEEKDAY_SHORT = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"]

/**
 * Dias da semana por extenso curto, juntando sequências: [1..6] -> "seg a
 * sáb", [0..6] -> "todos os dias", [1, 3, 5] -> "seg, qua, sex".
 */
export const formatWeekdays = (weekdays: readonly number[]) => {
  const set = new Set(weekdays)
  if (set.size === 7) return "todos os dias"
  const ordered = WEEK_ORDER.filter((day) => set.has(day))
  const runs: Weekday[][] = []
  for (const day of ordered) {
    const run = runs.at(-1)
    const previous = run?.at(-1)
    const isNext =
      previous !== undefined &&
      WEEK_ORDER.indexOf(day) === WEEK_ORDER.indexOf(previous) + 1
    if (run && isNext) run.push(day)
    else runs.push([day])
  }
  return runs
    .map((run) =>
      run.length >= 3
        ? `${WEEKDAY_SHORT[run[0]]} a ${WEEKDAY_SHORT[run.at(-1)!]}`
        : run.map((day) => WEEKDAY_SHORT[day]).join(", "),
    )
    .join(", ")
}

export type TimeBlockInputError =
  | "INVALID_RANGE"
  | "NOT_ON_5_MIN"
  | "INVALID_KIND"
  | "INVALID_WEEKDAYS"
  | "INVALID_VALIDITY"

/**
 * As regras dos CHECKs da migração, para o servidor recusar com mensagem
 * antes de o banco recusar com exceção (e a tela travar o Salvar).
 */
export const validateTimeBlockRule = (
  block: PublicTimeBlock,
): TimeBlockInputError | null => {
  const { startMinute, endMinute } = block
  if (
    !Number.isInteger(startMinute) ||
    !Number.isInteger(endMinute) ||
    startMinute < 0 ||
    endMinute > MINUTES_PER_DAY ||
    endMinute <= startMinute
  ) {
    return "INVALID_RANGE"
  }
  if (
    startMinute % START_GRANULARITY !== 0 ||
    endMinute % START_GRANULARITY !== 0
  ) {
    return "NOT_ON_5_MIN"
  }
  const isSingle = block.date !== null
  if (isSingle === block.weekdays.length > 0) return "INVALID_KIND"
  if (
    block.weekdays.some((day) => !Number.isInteger(day) || day < 0 || day > 6)
  ) {
    return "INVALID_WEEKDAYS"
  }
  if (isSingle && (block.validFrom !== null || block.validUntil !== null)) {
    return "INVALID_VALIDITY"
  }
  if (
    block.validFrom !== null &&
    block.validUntil !== null &&
    block.validFrom > block.validUntil
  ) {
    return "INVALID_VALIDITY"
  }
  return null
}
