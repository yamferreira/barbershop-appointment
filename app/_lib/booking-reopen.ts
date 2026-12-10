import { Prisma, type PrismaClient } from "../generated/prisma"
import { lockBarberDay } from "./barber-day-lock"
import { toDayIntervals } from "./schedule-engine"
import { intervalsOverlap } from "./time-blocks"
import { getBarbershopDayKey, getBarbershopDayRange } from "./timezone"

/**
 * Reabre um agendamento CONCLUIDO (volta para CONFIRMADO): desfaz um
 * "Concluir" clicado por engano. Usado pela ação do admin e pelo script de
 * manutenção, por isso fica fora de "use server" e sem server-only.
 *
 * - Só CONCLUIDO. O status entra no where da escrita: uma mudança gravada
 *   entre a leitura e a escrita não é sobrescrita.
 * - Recusa se outro agendamento ativo do mesmo barbeiro ocupa parte do
 *   horário. Com as regras atuais um concluído continua ocupando o horário
 *   (nada novo se sobrepõe a ele), então isto protege dados antigos ou
 *   gravados por fora; o índice único parcial pega o mesmo início exato
 *   (P2002) e cai na mesma mensagem.
 * - Na mesma trava da agenda do dia que `createBooking` e o reagendamento
 *   usam: ninguém ocupa o horário entre a checagem e a escrita.
 * - Não olha expediente, bloqueio nem se o horário já passou: reabrir só
 *   devolve o agendamento ao estado de antes do clique.
 */

export type ReopenResult =
  | { ok: true }
  | {
      ok: false
      reason: "NOT_FOUND" | "NOT_CONCLUDED" | "SLOT_TAKEN"
      message: string
    }

const NOT_FOUND: ReopenResult = {
  ok: false,
  reason: "NOT_FOUND",
  message: "Agendamento não encontrado.",
}

const NOT_CONCLUDED: ReopenResult = {
  ok: false,
  reason: "NOT_CONCLUDED",
  message: "Só um agendamento concluído pode ser reaberto.",
}

const SLOT_TAKEN: ReopenResult = {
  ok: false,
  reason: "SLOT_TAKEN",
  message:
    "Não dá para reabrir: o horário já está ocupado por outro agendamento. Remarque ou cancele o outro antes.",
}

type ReopenClient = Pick<PrismaClient, "$transaction">

type ReadClient = Pick<Prisma.TransactionClient, "booking">

/**
 * Outro agendamento ativo (não cancelado) do mesmo barbeiro ocupa parte do
 * horário? Só lê: o script de manutenção usa no dry-run, e a reabertura usa
 * dentro da transação, depois da trava.
 */
export const hasReopenConflict = async (
  client: ReadClient,
  booking: {
    id: string
    barberId: string
    date: Date
    durationMinutes: number
  },
) => {
  const dayKey = getBarbershopDayKey(booking.date)
  const day = getBarbershopDayRange(dayKey)
  const others = await client.booking.findMany({
    where: {
      barberId: booking.barberId,
      date: { gte: day.start, lt: day.end },
      status: { not: "CANCELADO" },
      id: { not: booking.id },
    },
    select: { date: true, durationMinutes: true },
  })
  const [own] = toDayIntervals([booking], dayKey)
  return toDayIntervals(others, dayKey).some((other) =>
    intervalsOverlap(own, other),
  )
}

export const reopenConcludedBooking = async (
  client: ReopenClient,
  bookingId: string,
): Promise<ReopenResult> => {
  try {
    return await client.$transaction(async (tx) => {
      const booking = await tx.booking.findUnique({
        where: { id: bookingId },
        select: {
          id: true,
          barberId: true,
          date: true,
          durationMinutes: true,
          status: true,
        },
      })
      if (!booking) return NOT_FOUND
      if (booking.status !== "CONCLUIDO") return NOT_CONCLUDED

      await lockBarberDay(tx, booking.barberId, booking.date)

      if (await hasReopenConflict(tx, booking)) return SLOT_TAKEN

      const { count } = await tx.booking.updateMany({
        where: { id: booking.id, status: "CONCLUIDO" },
        data: { status: "CONFIRMADO" },
      })
      return count === 0 ? NOT_CONCLUDED : { ok: true as const }
    })
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      return SLOT_TAKEN
    }
    throw error
  }
}
