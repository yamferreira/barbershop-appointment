"use server"

import { db } from "../_lib/prisma"
import { type OccupancyWindow, validateOccupancyRange } from "../_lib/occupancy"
import { getBarbershopDayRange, getBarbershopTodayKey } from "../_lib/timezone"

// Os agendamentos do próprio usuário (home e /bookings) NÃO moram aqui: este
// arquivo é "use server" e todo export dele é endpoint público. Eles estão em
// `app/_lib/user-bookings.ts`, que é server-only e lê o usuário da sessão.

/**
 * Agendamentos que ocupam a agenda numa janela de dias [from, to), para o
 * fluxo de agendamento montar os horários de qualquer dia da janela sem
 * voltar ao servidor. Pública e sem login, como a lista por dia que substitui.
 *
 * A janela é validada (`validateOccupancyRange`): chaves "yyyy-MM-dd" reais,
 * no máximo 62 dias, nada inteiramente no passado; um começo antes de hoje
 * vira hoje. Janela inválida devolve `null`. A janela devolvida é a que foi
 * de fato lida, e é por ela que o cliente sabe quais dias tem.
 *
 * Não filtra por serviço nem por barbeiro: para um mesmo barbeiro, qualquer
 * agendamento ativo às 10:00 ocupa as 10:00, e quem monta os horários separa
 * por barbeiro. Cancelado não ocupa (o índice único parcial é
 * `WHERE status <> 'CANCELADO'`).
 *
 * O retorno é enxuto de propósito: atravessa para o client, então vão só
 * barbeiro, início e duração (a coluna do próprio Booking, que é a soma dos
 * serviços dele). Nada de nome, telefone ou serviço.
 */
export const getOccupancy = async (
  range: unknown,
): Promise<OccupancyWindow | null> => {
  const checked = validateOccupancyRange(range, getBarbershopTodayKey())
  if (!checked.ok) return null
  const { from, to } = checked.range

  const bookings = await db.booking.findMany({
    where: {
      date: {
        gte: getBarbershopDayRange(from).start,
        lt: getBarbershopDayRange(to).start,
      },
      status: { not: "CANCELADO" },
    },
    select: { barberId: true, date: true, durationMinutes: true },
    orderBy: { date: "asc" },
  })

  return { from, to, bookings }
}
