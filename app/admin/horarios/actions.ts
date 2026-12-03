"use server"

import { revalidatePath } from "next/cache"
import { z } from "zod"
import { requireBarbeiro } from "@/app/_lib/auth"
import {
  formatServiceNames,
  serviceDisplayOrder,
} from "@/app/_lib/booking-display"
import { db } from "@/app/_lib/prisma"
import { getScheduleConfig } from "@/app/_lib/schedule-config"
import {
  type DayHours,
  getDayHours,
  HOURS_GRANULARITY,
  MIN_NOTICE_OPTIONS,
  MINUTES_PER_DAY,
  SLOT_STEPS,
  toDayIntervals,
  type WeeklyHours,
} from "@/app/_lib/schedule-engine"
import { formatInBarbershopTz, getBarbershopDayKey } from "@/app/_lib/timezone"

/** Agendamento futuro que fica fora do horário novo, para o aviso. */
export interface OutOfHoursBooking {
  id: string
  clientName: string
  barberName: string
  serviceNames: string
  /** `Booking.guestPhone` (nome histórico: vale para todo agendamento). */
  phone: string | null
  /** "sáb., 05/12" */
  dayLabel: string
  /** "19:30" */
  time: string
}

type SaveScheduleResult =
  | { success: true }
  | { success: false; needsConfirmation: true; bookings: OutOfHoursBooking[] }
  | { success: false; needsConfirmation: false; message: string }

const minuteField = z
  .number()
  .int()
  .min(0)
  .max(MINUTES_PER_DAY)
  .multipleOf(HOURS_GRANULARITY)

// Tudo vem do client, então nada aqui é confiado: os mesmos limites dos
// CHECKs da migração, para o erro sair como mensagem e não como exceção do
// banco.
const scheduleSchema = z.object({
  weeklyHours: z
    .array(
      z
        .object({
          weekday: z.number().int().min(0).max(6),
          isOpen: z.boolean(),
          openMinute: minuteField,
          closeMinute: minuteField,
        })
        .refine((day) => day.openMinute < day.closeMinute, {
          message: "O fechamento precisa ser depois da abertura.",
        }),
    )
    .length(7)
    .refine((days) => new Set(days.map((day) => day.weekday)).size === 7, {
      message: "Cada dia da semana precisa aparecer uma vez.",
    }),
  settings: z.object({
    slotStepMinutes: z.literal(SLOT_STEPS),
    smartGrouping: z.boolean(),
    minNoticeMinutes: z.literal(MIN_NOTICE_OPTIONS),
  }),
})

const isOutside = (
  weekly: WeeklyHours,
  dayKey: string,
  interval: { start: number; end: number },
) => {
  const hours: DayHours = getDayHours(weekly, dayKey)
  return (
    !hours.isOpen ||
    interval.start < hours.openMinute ||
    interval.end > hours.closeMinute
  )
}

/**
 * Agendamentos confirmados e futuros que o horário novo deixa de fora, e que
 * o horário atual ainda cobria: avisar de novo sobre um que já estava fora
 * faria o aviso aparecer em todo salvamento, até numa troca de grade.
 *
 * Não exportado de propósito: todo export de um arquivo "use server" vira
 * endpoint público, e isto devolve nome e telefone de clientes. Só
 * `saveSchedule`, que exige barbeiro, chama.
 */
const findNewlyOutOfHours = async (
  current: WeeklyHours,
  next: WeeklyHours,
): Promise<OutOfHoursBooking[]> => {
  const bookings = await db.booking.findMany({
    where: { status: "CONFIRMADO", date: { gt: new Date() } },
    include: {
      services: { include: { service: true }, ...serviceDisplayOrder },
      user: true,
      barber: { select: { name: true } },
    },
    orderBy: { date: "asc" },
  })

  return bookings
    .filter((booking) => {
      const dayKey = getBarbershopDayKey(booking.date)
      const [interval] = toDayIntervals([booking], dayKey)
      return (
        isOutside(next, dayKey, interval) &&
        !isOutside(current, dayKey, interval)
      )
    })
    .map((booking) => ({
      id: booking.id,
      clientName: booking.user?.name ?? booking.guestName ?? "Cliente sem nome",
      barberName: booking.barber.name,
      serviceNames: formatServiceNames(booking.services),
      phone: booking.guestPhone,
      dayLabel: formatInBarbershopTz(booking.date, "EEE, dd/MM"),
      time: formatInBarbershopTz(booking.date, "HH:mm"),
    }))
}

/**
 * Salva o horário da semana e os ajustes da oferta de uma vez.
 *
 * Se o horário novo deixar de fora agendamentos futuros, a primeira chamada
 * não grava e devolve a lista (nome, telefone, dia e hora) para o aviso. Com
 * `confirmed`, grava mesmo assim. Nada é cancelado: os agendamentos continuam
 * valendo, e avisar o cliente é com o barbeiro, por fora do sistema.
 */
export const saveSchedule = async (
  input: unknown,
  confirmed?: boolean,
): Promise<SaveScheduleResult> => {
  await requireBarbeiro()

  const parsed = scheduleSchema.safeParse(input)
  if (!parsed.success) {
    return {
      success: false,
      needsConfirmation: false,
      message:
        parsed.error.issues[0]?.message ??
        "Horário inválido. Confira os dias e tente de novo.",
    }
  }
  const { weeklyHours, settings } = parsed.data

  if (!confirmed) {
    const current = await getScheduleConfig()
    const outside = await findNewlyOutOfHours(
      current.weeklyHours,
      weeklyHours as DayHours[],
    )
    if (outside.length > 0) {
      return { success: false, needsConfirmation: true, bookings: outside }
    }
  }

  await db.$transaction([
    ...weeklyHours.map((day) =>
      db.businessHours.upsert({
        where: { weekday: day.weekday },
        create: day,
        update: {
          isOpen: day.isOpen,
          openMinute: day.openMinute,
          closeMinute: day.closeMinute,
        },
      }),
    ),
    db.scheduleSettings.upsert({
      where: { id: 1 },
      create: { id: 1, ...settings },
      update: settings,
    }),
  ])

  revalidatePath("/")
  revalidatePath("/admin/horarios")

  return { success: true }
}
