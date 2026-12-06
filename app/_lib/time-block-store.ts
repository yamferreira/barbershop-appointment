import "server-only"

import { Prisma } from "../generated/prisma"
import { dateOnlyToDayKey, dayKeyToDateOnly } from "./date-only"
import { db } from "./prisma"
import {
  getDayTimeBlocks,
  type DayTimeBlock,
  type PublicTimeBlock,
} from "./time-blocks"

/**
 * Leitura dos bloqueios de horário no banco, convertida para a regra pura de
 * `time-blocks.ts` (dias como "yyyy-MM-dd", sem `Date`).
 *
 * Server-only e fora de "use server": não é endpoint. O que tem `name` só
 * chega a telas e actions do admin; para o cliente sai `PublicTimeBlock`.
 */

/** O que o banco devolve de um bloqueio, para converter. */
interface TimeBlockRow {
  barberId: string | null
  startMinute: number
  endMinute: number
  date: Date | null
  weekdays: number[]
  validFrom: Date | null
  validUntil: Date | null
}

const toKey = (date: Date | null) => (date ? dateOnlyToDayKey(date) : null)

/** Linha do banco -> regra pura, sem nada além do que a regra usa. */
export const toPublicTimeBlock = (row: TimeBlockRow): PublicTimeBlock => ({
  barberId: row.barberId,
  startMinute: row.startMinute,
  endMinute: row.endMinute,
  date: toKey(row.date),
  // A coluna é nula no banco (como o Prisma cria listas); o CHECK garante
  // que nunca fica, mas a conversão não depende disso.
  weekdays: row.weekdays ?? [],
  validFrom: toKey(row.validFrom),
  validUntil: toKey(row.validUntil),
})

const ruleSelect = {
  barberId: true,
  startMinute: true,
  endMinute: true,
  date: true,
  weekdays: true,
  validFrom: true,
  validUntil: true,
} as const

/**
 * Tabela ausente (código publicado antes da migração `time_block`): vale como
 * "nenhum bloqueio", para a home e o agendamento não caírem. Fica no log.
 */
const isMissingTable = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError &&
  error.code === "P2021"

const withMissingTableFallback = async <T>(
  query: () => Promise<T[]>,
): Promise<T[]> => {
  try {
    return await query()
  } catch (error) {
    if (isMissingTable(error)) {
      console.error(
        "Tabela TimeBlock ausente (migração time_block não aplicada?). Seguindo sem bloqueios de horário.",
        error,
      )
      return []
    }
    throw error
  }
}

/**
 * Filtro no banco: ativos e que ainda valem a partir de `fromDayKey` (o
 * avulso de um dia passado e o repetido que já terminou ficam de fora).
 */
const stillValidFrom = (fromDayKey: string): Prisma.TimeBlockWhereInput => {
  const from = dayKeyToDateOnly(fromDayKey)
  return {
    active: true,
    OR: [
      { date: { gte: from } },
      { date: null, OR: [{ validUntil: null }, { validUntil: { gte: from } }] },
    ],
  }
}

/**
 * Bloqueios ativos de hoje em diante, para a tela do cliente. Sem `name`:
 * o `select` nem pede a coluna.
 */
export const getPublicTimeBlocks = (
  todayKey: string,
): Promise<PublicTimeBlock[]> =>
  withMissingTableFallback(async () => {
    const rows = await db.timeBlock.findMany({
      where: stillValidFrom(todayKey),
      select: ruleSelect,
      orderBy: { startMinute: "asc" },
    })
    return rows.map(toPublicTimeBlock)
  })

/** Bloqueio com o nome, para o admin (aviso de reagendamento, visão do dia). */
export type NamedTimeBlock = PublicTimeBlock & { id: string; name: string }

/**
 * Bloqueios que valem no dia `dayKey` para o barbeiro (os dele e os da
 * barbearia inteira), com o nome. Sem `barberId`, os de todos.
 *
 * `client` existe para a leitura rodar dentro da transação que vai gravar,
 * depois da trava da agenda do barbeiro.
 */
export const findDayTimeBlocks = ({
  dayKey,
  barberId,
  client = db,
}: {
  dayKey: string
  barberId?: string
  client?: Prisma.TransactionClient
}): Promise<DayTimeBlock<NamedTimeBlock>[]> =>
  withMissingTableFallback(async () => {
    const rows = await client.timeBlock.findMany({
      where: {
        AND: [
          stillValidFrom(dayKey),
          barberId ? { OR: [{ barberId: null }, { barberId }] } : {},
        ],
      },
      select: { id: true, name: true, ...ruleSelect },
    })
    const named = rows.map((row) => ({
      ...toPublicTimeBlock(row),
      id: row.id,
      name: row.name,
    }))
    return getDayTimeBlocks(named, dayKey, barberId)
  })
