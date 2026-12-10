"use server"

import { revalidatePath } from "next/cache"
import { Prisma } from "@/app/generated/prisma"
import { requireBarbeiro } from "@/app/_lib/auth"
import { findBlockForBarber } from "@/app/_lib/blocked-dates"
import {
  checkBookableSlot,
  lockBarberDay,
  SlotUnavailable,
} from "@/app/_lib/booking-slot"
import type { CollidingTimeBlock } from "@/app/_lib/time-blocks"
import { getScheduleConfig } from "@/app/_lib/schedule-config"
import { db } from "@/app/_lib/prisma"
import { reopenConcludedBooking } from "@/app/_lib/booking-reopen"
import { canCompleteBooking } from "@/app/_lib/booking-status"
import {
  barbershopDateTime,
  formatInBarbershopTz,
  getBarbershopDayKey,
  getBarbershopDayRange,
  isDayKey,
} from "@/app/_lib/timezone"

/**
 * Conta agendamentos por dia (yyyy-MM-dd) num intervalo, para os badges do
 * calendário mensal do admin. Conta só CONFIRMADO (o que ainda vai
 * acontecer): cancelados e concluídos ficam fora do resumo, um dia só com
 * eles aparece sem indicador. A lista do dia mostra todos os status, em
 * grupos (`groupDayAgenda`).
 *
 * Como "Concluir" só vale a partir do horário de início, um dia futuro não
 * tem concluído: ali o número é tudo o que ocupa a agenda.
 *
 * `barberId` restringe a contagem a um barbeiro; sem ele, soma todos.
 *
 * `from` e `to` são dias "yyyy-MM-dd" (inclusive), e a chave de cada contagem
 * é o dia do agendamento em São Paulo, não no fuso do servidor.
 */
export const getMonthBookingCounts = async ({
  from,
  to,
  barberId,
}: {
  from: string
  to: string
  barberId?: string
}) => {
  await requireBarbeiro()

  if (!isDayKey(from) || !isDayKey(to)) return {}

  const bookings = await db.booking.findMany({
    where: {
      date: {
        gte: getBarbershopDayRange(from).start,
        lt: getBarbershopDayRange(to).end,
      },
      status: "CONFIRMADO",
      ...(barberId && { barberId }),
    },
    select: { date: true },
  })

  const counts: Record<string, number> = {}
  for (const booking of bookings) {
    const key = getBarbershopDayKey(booking.date)
    counts[key] = (counts[key] ?? 0) + 1
  }
  return counts
}

/**
 * Concluir ou cancelar um agendamento CONFIRMADO.
 *
 * - Só a partir de CONFIRMADO: concluído e cancelado não mudam por aqui
 *   (concluído volta com `reopenBooking`).
 * - Concluir só quando o horário de início já chegou (`canCompleteBooking`).
 *   Cancelar vale a qualquer hora.
 * - O status entra no where: uma mudança gravada entre a leitura e a escrita
 *   (o cliente cancelando pelo link) não é sobrescrita.
 */
export const updateBookingStatus = async (
  bookingId: string,
  status: "CONCLUIDO" | "CANCELADO",
) => {
  await requireBarbeiro()

  // Argumento de Server Action chega do navegador: confere o valor.
  if (status !== "CONCLUIDO" && status !== "CANCELADO") {
    return { success: false as const, message: "Ação inválida." }
  }

  const booking = await db.booking.findUnique({
    where: { id: bookingId },
  })

  if (!booking) {
    return {
      success: false as const,
      message: "Agendamento não encontrado.",
    }
  }

  if (booking.status !== "CONFIRMADO") {
    return {
      success: false as const,
      message:
        booking.status === "CANCELADO"
          ? "Este agendamento já foi cancelado."
          : "Este agendamento já foi concluído.",
    }
  }

  if (status === "CONCLUIDO" && !canCompleteBooking(booking, new Date())) {
    return {
      success: false as const,
      message: `Só dá para concluir a partir do horário do agendamento (${formatInBarbershopTz(booking.date, "dd/MM 'às' HH:mm")}).`,
    }
  }

  const { count } = await db.booking.updateMany({
    where: { id: bookingId, status: "CONFIRMADO" },
    data: { status },
  })

  if (count === 0) {
    return {
      success: false as const,
      message: "Este agendamento mudou de status. Atualize a página.",
    }
  }

  revalidatePath("/admin")
  revalidatePath("/admin/agendamentos")

  return { success: true as const }
}

/**
 * "Reabrir": volta um agendamento CONCLUIDO para CONFIRMADO, para desfazer
 * um "Concluir" clicado por engano. A regra está em `reopenConcludedBooking`.
 */
export const reopenBooking = async (bookingId: string) => {
  await requireBarbeiro()

  if (typeof bookingId !== "string" || !bookingId) {
    return { success: false as const, message: "Agendamento não encontrado." }
  }

  const result = await reopenConcludedBooking(db, bookingId)
  if (!result.ok) {
    return { success: false as const, message: result.message }
  }

  revalidatePath("/admin")
  revalidatePath("/admin/agendamentos")

  return { success: true as const }
}

export type RescheduleResult =
  | { success: true }
  /**
   * Nada foi gravado: o horário cai num bloqueio de horário (almoço). A tela
   * pergunta se reagenda mesmo assim e, se sim, chama de novo com
   * `confirmed`.
   */
  | {
      success: false
      needsConfirmation: true
      timeBlocks: CollidingTimeBlock[]
    }
  | { success: false; needsConfirmation?: false; message: string }

/**
 * O bloqueio de horário apareceu entre a primeira checagem e a de dentro da
 * transação: desfaz e volta a pedir confirmação.
 */
class NeedsTimeBlockConfirmation extends Error {
  constructor(readonly timeBlocks: CollidingTimeBlock[]) {
    super("needs time block confirmation")
  }
}

/**
 * `novoDia` é "yyyy-MM-dd" e `novoHorario` "HH:mm", ambos de parede em São
 * Paulo: o instante é montado aqui, no fuso da barbearia, e não no do
 * servidor (em UTC, 16:00 virava 13:00 de São Paulo).
 *
 * Por cima de um bloqueio de horário o barbeiro pode, mas com aviso: sem
 * `confirmed`, a resposta é "precisa de confirmação" (não um erro) com os
 * bloqueios no caminho; com `confirmed`, grava. O resto (expediente, outro
 * agendamento, dia bloqueado) continua recusado de vez.
 */
export const rescheduleBooking = async (
  bookingId: string,
  novoDia: string,
  novoHorario: string,
  confirmed?: boolean,
): Promise<RescheduleResult> => {
  await requireBarbeiro()

  const allowTimeBlocks = confirmed === true

  const booking = await db.booking.findUnique({
    where: { id: bookingId },
  })

  if (!booking) {
    return {
      success: false as const,
      message: "Agendamento não encontrado.",
    }
  }

  // Concluído ou cancelado não muda de horário: concluído volta com
  // "Reabrir" e cancelado já liberou o horário dele.
  if (booking.status !== "CONFIRMADO") {
    return {
      success: false as const,
      message: "Só um agendamento confirmado pode ser remarcado.",
    }
  }

  if (!isDayKey(novoDia)) {
    return {
      success: false as const,
      message: "Data inválida.",
    }
  }

  if (
    typeof novoHorario !== "string" ||
    !/^([01]\d|2[0-3]):([0-5]\d)$/.test(novoHorario)
  ) {
    return {
      success: false as const,
      message: "Horário inválido. Use o formato HH:mm.",
    }
  }

  const newDate = barbershopDateTime(novoDia, novoHorario)

  // O reagendamento mantém o barbeiro do agendamento, então o bloqueio que
  // vale é o da barbearia inteira ou o desse barbeiro.
  const blockedDate = await findBlockForBarber(newDate, booking.barberId)
  if (blockedDate) {
    return {
      success: false as const,
      message: `Indisponível: ${blockedDate.reason ?? "Data bloqueada"}`,
    }
  }

  // Mesma checagem de integridade do `createBooking`: dia aberto, dentro do
  // expediente, múltiplo de 5 e sem sobrepor outro agendamento do mesmo
  // barbeiro (o próprio fica de fora). A duração é a coluna do Booking, a
  // soma dos serviços dele.
  //
  // Esta passada recusa cedo; a que vale é a de dentro da transação.
  const schedule = await getScheduleConfig()
  const slot = await checkBookableSlot({
    barberId: booking.barberId,
    start: newDate,
    durationMinutes: booking.durationMinutes,
    excludeBookingId: booking.id,
    schedule,
    allowTimeBlocks,
  })
  if (!slot.ok) {
    if (slot.reason === "TIME_BLOCK") {
      return {
        success: false,
        needsConfirmation: true,
        timeBlocks: slot.timeBlocks,
      }
    }
    return { success: false as const, message: slot.message }
  }

  try {
    // Trava a agenda do barbeiro no dia de destino e checa de novo dentro da
    // transação, com o mesmo `tx`: um cliente marcando 9:15 enquanto o
    // barbeiro move outro para 9:00 não passam os dois.
    await db.$transaction(async (tx) => {
      await lockBarberDay(tx, booking.barberId, newDate)
      const recheck = await checkBookableSlot({
        barberId: booking.barberId,
        start: newDate,
        durationMinutes: booking.durationMinutes,
        excludeBookingId: booking.id,
        client: tx,
        schedule,
        allowTimeBlocks,
      })
      if (!recheck.ok) {
        if (recheck.reason === "TIME_BLOCK") {
          throw new NeedsTimeBlockConfirmation(recheck.timeBlocks)
        }
        throw new SlotUnavailable(recheck.message)
      }

      await tx.booking.update({
        where: { id: bookingId },
        data: { date: newDate },
      })
    })
  } catch (error) {
    if (error instanceof NeedsTimeBlockConfirmation) {
      return {
        success: false,
        needsConfirmation: true,
        timeBlocks: error.timeBlocks,
      }
    }
    if (error instanceof SlotUnavailable) {
      return { success: false as const, message: error.message }
    }
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      return {
        success: false as const,
        message: "Já existe um agendamento nesse horário.",
      }
    }
    throw error
  }

  revalidatePath("/admin")
  revalidatePath("/admin/agendamentos")

  return { success: true as const }
}
