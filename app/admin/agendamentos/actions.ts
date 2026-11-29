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
import { getScheduleConfig } from "@/app/_lib/schedule-config"
import { db } from "@/app/_lib/prisma"
import {
  barbershopDateTime,
  getBarbershopDayKey,
  getBarbershopDayRange,
  isDayKey,
} from "@/app/_lib/timezone"

/**
 * Conta agendamentos por dia (yyyy-MM-dd) num intervalo, para os badges do
 * calendário mensal do admin. Conta só CONFIRMADO (o que ainda vai
 * acontecer): cancelados e concluídos ficam fora do resumo, um dia só com
 * eles aparece sem indicador. A lista de detalhes da página continua
 * mostrando todos os status, com a marcação visual que já os diferencia.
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

export const updateBookingStatus = async (
  bookingId: string,
  status: "CONCLUIDO" | "CANCELADO",
) => {
  await requireBarbeiro()

  const booking = await db.booking.findUnique({
    where: { id: bookingId },
  })

  if (!booking) {
    return {
      success: false as const,
      message: "Agendamento não encontrado.",
    }
  }

  await db.booking.update({
    where: { id: bookingId },
    data: { status },
  })

  revalidatePath("/admin")
  revalidatePath("/admin/agendamentos")

  return { success: true as const }
}

/**
 * `novoDia` é "yyyy-MM-dd" e `novoHorario` "HH:mm", ambos de parede em São
 * Paulo: o instante é montado aqui, no fuso da barbearia, e não no do
 * servidor (em UTC, 16:00 virava 13:00 de São Paulo).
 */
export const rescheduleBooking = async (
  bookingId: string,
  novoDia: string,
  novoHorario: string,
) => {
  await requireBarbeiro()

  const booking = await db.booking.findUnique({
    where: { id: bookingId },
  })

  if (!booking) {
    return {
      success: false as const,
      message: "Agendamento não encontrado.",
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
  })
  if (!slot.ok) {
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
      })
      if (!recheck.ok) throw new SlotUnavailable(recheck.message)

      await tx.booking.update({
        where: { id: bookingId },
        data: { date: newDate },
      })
    })
  } catch (error) {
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
