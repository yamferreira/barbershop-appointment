import "server-only"

import { Prisma } from "../generated/prisma"
import { dateOnlyToDayKey, dayKeyToDateOnly } from "./date-only"
import { db } from "./prisma"
import {
  findSpecialHoursForDay,
  type PublicSpecialHours,
} from "./special-hours"

/**
 * Leitura dos horários especiais no banco, convertida para a regra pura de
 * `special-hours.ts` (dias como "yyyy-MM-dd", sem `Date`).
 *
 * Server-only e fora de "use server": não é endpoint. O que tem `name` só
 * chega a telas e actions do admin; para o cliente sai `PublicSpecialHours`.
 */

interface SpecialHoursRow {
  barberId: string | null
  startDate: Date
  endDate: Date
  closed: boolean
  openMinute: number | null
  closeMinute: number | null
}

/** Linha do banco -> regra pura, sem nada além do que a regra usa. */
export const toPublicSpecialHours = (
  row: SpecialHoursRow,
): PublicSpecialHours => ({
  barberId: row.barberId,
  startDate: dateOnlyToDayKey(row.startDate),
  endDate: dateOnlyToDayKey(row.endDate),
  closed: row.closed,
  openMinute: row.closed ? null : row.openMinute,
  closeMinute: row.closed ? null : row.closeMinute,
})

export const specialHoursRuleSelect = {
  barberId: true,
  startDate: true,
  endDate: true,
  closed: true,
  openMinute: true,
  closeMinute: true,
} as const

/**
 * Tabela ausente (código publicado antes da migração `special_hours`): vale
 * como "nenhum horário especial", para a home e o agendamento não caírem e a
 * agenda seguir pelo horário da semana. Fica no log.
 */
const withMissingTableFallback = async <T>(
  query: () => Promise<T[]>,
): Promise<T[]> => {
  try {
    return await query()
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2021"
    ) {
      console.error(
        "Tabela SpecialHours ausente (migração special_hours não aplicada?). Seguindo sem horários especiais.",
        error,
      )
      return []
    }
    throw error
  }
}

/**
 * Horários especiais que ainda não terminaram, para a tela do cliente. Sem
 * `name`: o `select` nem pede a coluna.
 */
export const getPublicSpecialHours = (
  todayKey: string,
): Promise<PublicSpecialHours[]> =>
  withMissingTableFallback(async () => {
    const rows = await db.specialHours.findMany({
      where: { endDate: { gte: dayKeyToDateOnly(todayKey) } },
      select: specialHoursRuleSelect,
      orderBy: { startDate: "asc" },
    })
    return rows.map(toPublicSpecialHours)
  })

/**
 * Os horários especiais que cobrem o dia `dayKey` para o barbeiro (os dele e
 * os da barbearia inteira). Quem resolve qual vale é `resolveDayHours`.
 *
 * `client` existe para a leitura rodar dentro da transação que vai gravar,
 * depois da trava da agenda do barbeiro.
 */
export const findDaySpecialHours = ({
  dayKey,
  barberId,
  client = db,
}: {
  dayKey: string
  barberId: string
  client?: Prisma.TransactionClient
}): Promise<PublicSpecialHours[]> =>
  withMissingTableFallback(async () => {
    const day = dayKeyToDateOnly(dayKey)
    const rows = await client.specialHours.findMany({
      where: {
        startDate: { lte: day },
        endDate: { gte: day },
        OR: [{ barberId: null }, { barberId }],
      },
      select: specialHoursRuleSelect,
    })
    const rules = rows.map(toPublicSpecialHours)
    // O filtro do banco já é o da regra; passar pela regra pura de novo
    // garante que servidor e tela escolhem igual.
    const chosen = findSpecialHoursForDay(rules, dayKey, barberId)
    return chosen ? [chosen] : []
  })
