"use server"

import { revalidatePath } from "next/cache"
import { z } from "zod"
import { requireBarbeiro } from "@/app/_lib/auth"
import {
  formatBookingEnd,
  formatServiceNames,
  serviceDisplayOrder,
  bookingClientName,
  NO_CLIENT_NAME,
} from "@/app/_lib/booking-display"
import { isDayBlockedFor } from "@/app/_lib/booking-offer"
import { dateOnlyToDayKey, dayKeyToDateOnly } from "@/app/_lib/date-only"
import { sanitizeGuestName } from "@/app/_lib/guest-name"
import { db } from "@/app/_lib/prisma"
import { getScheduleConfig } from "@/app/_lib/schedule-config"
import {
  type DayHours,
  HOURS_GRANULARITY,
  MIN_NOTICE_OPTIONS,
  MINUTES_PER_DAY,
  SLOT_STEPS,
  START_GRANULARITY,
  toDayIntervals,
  type WeeklyHours,
} from "@/app/_lib/schedule-engine"
import {
  formatSpecialPeriod,
  isOutsideHours,
  type PublicSpecialHours,
  resolveDayHours,
  type SpecialHoursInputError,
  validateSpecialHoursRule,
} from "@/app/_lib/special-hours"
import {
  specialHoursRuleSelect,
  toPublicSpecialHours,
} from "@/app/_lib/special-hours-store"
import {
  formatInBarbershopTz,
  getBarbershopDayKey,
  getBarbershopDayRange,
  getBarbershopTodayKey,
  isDayKey,
} from "@/app/_lib/timezone"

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
  /** "19:30" no aviso do horário da semana; "19:30–20:30" no do especial. */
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

/**
 * O horário da semana só manda nos dias sem horário especial: num dia coberto
 * por um, trocar a semana não muda nada, e o aviso não fala dele.
 */
const isOutside = (
  weekly: WeeklyHours,
  specialHours: readonly PublicSpecialHours[],
  booking: { barberId: string },
  dayKey: string,
  interval: { start: number; end: number },
) =>
  isOutsideHours(
    resolveDayHours({
      weeklyHours: weekly,
      specialHours,
      dayKey,
      barberId: booking.barberId,
    }).hours,
    interval,
  )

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
  specialHours: readonly PublicSpecialHours[],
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
        isOutside(next, specialHours, booking, dayKey, interval) &&
        !isOutside(current, specialHours, booking, dayKey, interval)
      )
    })
    .map((booking) => ({
      id: booking.id,
      clientName: bookingClientName(booking) ?? NO_CLIENT_NAME,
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
      current.specialHours,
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

// ---------------------------------------------------------------------------
// Horários especiais
// ---------------------------------------------------------------------------

/** O que a tela manda ao salvar um horário especial. */
export interface SpecialHoursInput {
  /** Presente ao editar. */
  id?: string
  name: string
  /** "yyyy-MM-dd" */
  startDate: string
  /** "yyyy-MM-dd"; nulo = um dia só (o mesmo de `startDate`). */
  endDate: string | null
  kind: "open" | "closed"
  /** Minutos desde 00:00 em São Paulo; nulos no fechado. */
  openMinute: number | null
  closeMinute: number | null
  /** Nulo = barbearia inteira. */
  barberId: string | null
}

export type SaveSpecialHoursResult =
  | { success: true }
  /**
   * Nada foi gravado: o horário especial deixa de fora agendamentos
   * confirmados. A tela lista e pergunta; com `confirmed`, grava.
   */
  | { success: false; needsConfirmation: true; bookings: OutOfHoursBooking[] }
  | { success: false; needsConfirmation: false; message: string }

const specialMinuteField = z
  .number()
  .int()
  .min(0)
  .max(MINUTES_PER_DAY)
  .multipleOf(START_GRANULARITY)
  .nullable()

// Tudo vem do client: os mesmos limites dos CHECKs da migração, conferidos de
// novo em `validateSpecialHoursRule`, para o erro sair como mensagem.
const specialHoursSchema = z.object({
  id: z.string().min(1).optional(),
  name: z.string().max(200),
  startDate: z.string(),
  endDate: z.string().nullable(),
  kind: z.enum(["open", "closed"]),
  openMinute: specialMinuteField,
  closeMinute: specialMinuteField,
  barberId: z.string().nullable(),
})

const specialRuleErrorMessage: Record<SpecialHoursInputError, string> = {
  INVALID_PERIOD: "A data final precisa ser igual ou depois da inicial.",
  INVALID_KIND: "Escolha o horário de abertura e de fechamento.",
  INVALID_RANGE: "O fechamento precisa ser depois da abertura.",
  NOT_ON_5_MIN: "Use horários em múltiplos de 5 minutos.",
}

const specialInvalid = (message: string): SaveSpecialHoursResult => ({
  success: false,
  needsConfirmation: false,
  message,
})

/**
 * Telas que mostram ou usam o horário especial: a home (calendário e
 * horários do cliente), o admin e esta página.
 */
const revalidateSpecialHoursViews = () => {
  revalidatePath("/")
  revalidatePath("/admin")
  revalidatePath("/admin/agendamentos")
  revalidatePath("/admin/horarios")
}

/** Dois horários especiais do mesmo escopo no mesmo dia. */
class SpecialHoursOverlap extends Error {
  constructor(readonly userMessage: string) {
    super("special hours overlap")
  }
}

/**
 * O primeiro horário especial do mesmo escopo (barbearia inteira, ou o mesmo
 * barbeiro) com algum dia em comum, fora o próprio (ao editar). `client`
 * existe para a conferência que vale rodar dentro da transação, depois da
 * trava.
 */
const findOverlappingSpecialHours = async (
  client: Pick<typeof db, "specialHours">,
  rule: PublicSpecialHours,
  excludeId: string | undefined,
) => {
  const [overlapping] = await client.specialHours.findMany({
    where: {
      barberId: rule.barberId,
      startDate: { lte: dayKeyToDateOnly(rule.endDate) },
      endDate: { gte: dayKeyToDateOnly(rule.startDate) },
      ...(excludeId && { id: { not: excludeId } }),
    },
    select: { name: true, startDate: true, endDate: true },
    orderBy: { startDate: "asc" },
    take: 1,
  })
  return overlapping ?? null
}

const overlapMessage = (
  overlapping: { name: string; startDate: Date; endDate: Date },
  scopeLabel: string,
) =>
  `Já existe um horário especial ${scopeLabel} com dias em comum: "${overlapping.name}" (${formatSpecialPeriod(
    {
      startDate: dateOnlyToDayKey(overlapping.startDate),
      endDate: dateOnlyToDayKey(overlapping.endDate),
    },
  )}). Ajuste as datas ou edite o que já existe.`

/**
 * Agendamentos confirmados e futuros que ficam fora do horário depois da
 * troca (`next` no lugar de `previous`) e que antes ainda cabiam: avisar de
 * novo sobre quem já estava fora faria o aviso aparecer até numa troca de
 * nome.
 *
 * As duas pontas passam pela mesma prioridade da agenda (`resolveDayHours`):
 * dia bloqueado > horário especial > semana. Num dia bloqueado nada muda, e
 * no dia em que um horário especial de barbeiro vence o da barbearia, o da
 * barbearia não mexe nos agendamentos desse barbeiro.
 *
 * Não exportado de propósito: todo export de um arquivo "use server" vira
 * endpoint público, e isto devolve nome e telefone de clientes. Só as actions
 * que exigem barbeiro chamam.
 */
const findBookingsLeftOutside = async ({
  next,
  previous,
}: {
  next: PublicSpecialHours | null
  previous: (PublicSpecialHours & { id: string }) | null
}): Promise<OutOfHoursBooking[]> => {
  const periods = [next, previous].filter(
    (rule): rule is PublicSpecialHours => rule !== null,
  )
  if (periods.length === 0) return []

  const fromKey = periods.map((rule) => rule.startDate).sort()[0]
  const untilKey = periods
    .map((rule) => rule.endDate)
    .sort()
    .at(-1)!
  // Só o barbeiro do especial, quando os dois lados são dele.
  const scopeBarberId = periods.every(
    (rule) => rule.barberId !== null && rule.barberId === periods[0].barberId,
  )
    ? periods[0].barberId
    : null

  const now = new Date()
  const fromInstant = getBarbershopDayRange(fromKey).start
  const [bookings, schedule, specialRows, blockedRows] = await Promise.all([
    db.booking.findMany({
      where: {
        status: "CONFIRMADO",
        date: {
          gt: fromInstant > now ? fromInstant : now,
          lt: getBarbershopDayRange(untilKey).end,
        },
        ...(scopeBarberId && { barberId: scopeBarberId }),
      },
      include: {
        services: { include: { service: true }, ...serviceDisplayOrder },
        user: true,
        barber: { select: { name: true } },
      },
      orderBy: { date: "asc" },
    }),
    getScheduleConfig(),
    // Todos os especiais com algum dia no período, de qualquer escopo: o de
    // um barbeiro pode vencer o da barbearia no mesmo dia.
    db.specialHours.findMany({
      where: {
        startDate: { lte: dayKeyToDateOnly(untilKey) },
        endDate: { gte: dayKeyToDateOnly(fromKey) },
      },
      select: { id: true, ...specialHoursRuleSelect },
    }),
    db.blockedDate.findMany({
      where: {
        date: {
          gte: dayKeyToDateOnly(fromKey),
          lte: dayKeyToDateOnly(untilKey),
        },
      },
      select: { date: true, barberId: true },
    }),
  ])

  const current = specialRows.map((row) => ({
    ...toPublicSpecialHours(row),
    id: row.id,
  }))
  const after: PublicSpecialHours[] = [
    ...current.filter((rule) => rule.id !== previous?.id),
    ...(next ? [next] : []),
  ]

  return bookings
    .filter((booking) => {
      const dayKey = getBarbershopDayKey(booking.date)
      const [interval] = toDayIntervals([booking], dayKey)
      const resolve = (specialHours: readonly PublicSpecialHours[]) =>
        resolveDayHours({
          weeklyHours: schedule.weeklyHours,
          specialHours,
          dayKey,
          barberId: booking.barberId,
          dayBlocked: isDayBlockedFor(blockedRows, dayKey, booking.barberId),
        }).hours
      return (
        isOutsideHours(resolve(after), interval) &&
        !isOutsideHours(resolve(current), interval)
      )
    })
    .map((booking) => ({
      id: booking.id,
      clientName: bookingClientName(booking) ?? NO_CLIENT_NAME,
      barberName: booking.barber.name,
      serviceNames: formatServiceNames(booking.services),
      phone: booking.guestPhone,
      dayLabel: formatInBarbershopTz(booking.date, "EEE, dd/MM"),
      time: `${formatInBarbershopTz(booking.date, "HH:mm")}–${formatBookingEnd(
        booking.date,
        booking.durationMinutes,
      )}`,
    }))
}

/**
 * Cria (sem `id`) ou edita (com `id`) um horário especial.
 *
 * - Dois do mesmo escopo (barbearia inteira, ou o mesmo barbeiro) não podem
 *   ter dia em comum: a conferência que vale é dentro de uma transação com
 *   trava, para dois salvamentos ao mesmo tempo não passarem os dois.
 * - Se o horário novo deixar de fora agendamentos confirmados e futuros, a
 *   primeira chamada não grava e devolve a lista para o aviso. Com
 *   `confirmed`, grava mesmo assim. Nada é cancelado: avisar o cliente é com
 *   o barbeiro, por fora do sistema (a mesma regra do horário da semana e dos
 *   bloqueios).
 */
export const saveSpecialHours = async (
  input: unknown,
  confirmed?: boolean,
): Promise<SaveSpecialHoursResult> => {
  await requireBarbeiro()

  const parsed = specialHoursSchema.safeParse(input)
  if (!parsed.success) {
    return specialInvalid(
      "Horário especial inválido. Confira os campos e tente de novo.",
    )
  }
  const data = parsed.data

  const name = sanitizeGuestName(data.name)
  if (!name) {
    return specialInvalid("Dê um nome ao horário especial (ex.: Natal).")
  }

  const endDate = data.endDate || data.startDate
  if (!isDayKey(data.startDate) || !isDayKey(endDate)) {
    return specialInvalid("Data inválida.")
  }

  const closed = data.kind === "closed"
  const rule: PublicSpecialHours = {
    barberId: data.barberId || null,
    startDate: data.startDate,
    endDate,
    closed,
    openMinute: closed ? null : data.openMinute,
    closeMinute: closed ? null : data.closeMinute,
  }

  const ruleError = validateSpecialHoursRule(rule)
  if (ruleError) return specialInvalid(specialRuleErrorMessage[ruleError])

  const existing = data.id
    ? await db.specialHours.findUnique({ where: { id: data.id } })
    : null
  if (data.id && !existing) {
    return specialInvalid("Horário especial não encontrado.")
  }

  // Só ao criar: um antigo continua editável (para corrigir o nome, por
  // exemplo) depois de o período passar.
  if (!existing && rule.endDate < getBarbershopTodayKey()) {
    return specialInvalid("Esse período já passou. Escolha datas futuras.")
  }

  let scopeLabel = "para a barbearia inteira"
  if (rule.barberId) {
    const barber = await db.barber.findUnique({
      where: { id: rule.barberId },
      select: { id: true, name: true },
    })
    if (!barber) return specialInvalid("Barbeiro não encontrado.")
    scopeLabel = `para ${barber.name}`
  }

  // Primeira passada, fora da transação: recusa cedo, antes do aviso de
  // agendamentos (confirmar o aviso e depois ouvir "já existe" seria pior).
  const overlapping = await findOverlappingSpecialHours(db, rule, existing?.id)
  if (overlapping)
    return specialInvalid(overlapMessage(overlapping, scopeLabel))

  if (!confirmed) {
    const bookings = await findBookingsLeftOutside({
      next: rule,
      previous: existing
        ? { ...toPublicSpecialHours(existing), id: existing.id }
        : null,
    })
    if (bookings.length > 0) {
      return { success: false, needsConfirmation: true, bookings }
    }
  }

  const values = {
    name,
    startDate: dayKeyToDateOnly(rule.startDate),
    endDate: dayKeyToDateOnly(rule.endDate),
    closed: rule.closed,
    openMinute: rule.openMinute,
    closeMinute: rule.closeMinute,
    barberId: rule.barberId,
  }

  try {
    await db.$transaction(async (tx) => {
      // Uma trava para todos os horários especiais: salvar um é raro, e
      // assim dois salvamentos simultâneos nunca conferem a sobreposição
      // antes de o outro gravar. Chave de dois inteiros no espaço 3, longe
      // das de telefone (1) e conta (2) do `createBooking` e da de um
      // argumento da agenda do barbeiro.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(3, hashtext('special-hours'))`
      const clash = await findOverlappingSpecialHours(tx, rule, existing?.id)
      if (clash)
        throw new SpecialHoursOverlap(overlapMessage(clash, scopeLabel))

      if (existing) {
        await tx.specialHours.update({
          where: { id: existing.id },
          data: values,
        })
      } else {
        await tx.specialHours.create({ data: values })
      }
    })
  } catch (error) {
    if (error instanceof SpecialHoursOverlap) {
      return specialInvalid(error.userMessage)
    }
    throw error
  }

  revalidateSpecialHoursViews()
  return { success: true }
}

export type DeleteSpecialHoursResult =
  | { success: true }
  | { success: false; needsConfirmation: true; bookings: OutOfHoursBooking[] }
  | { success: false; needsConfirmation: false; message: string }

/**
 * Exclui um horário especial. Excluir também pode deixar agendamentos fora
 * do horário (um domingo aberto que volta a fechar): sem `confirmed`, a lista
 * vem para o aviso e nada é apagado. Nada é cancelado.
 */
export const deleteSpecialHours = async (
  id: string,
  confirmed?: boolean,
): Promise<DeleteSpecialHoursResult> => {
  await requireBarbeiro()

  const notFound = {
    success: false as const,
    needsConfirmation: false as const,
    message: "Horário especial não encontrado.",
  }
  if (typeof id !== "string" || !id) return notFound

  const existing = await db.specialHours.findUnique({ where: { id } })
  if (!existing) return notFound

  if (!confirmed) {
    const bookings = await findBookingsLeftOutside({
      next: null,
      previous: { ...toPublicSpecialHours(existing), id: existing.id },
    })
    if (bookings.length > 0) {
      return { success: false, needsConfirmation: true, bookings }
    }
  }

  // `deleteMany` não lança quando a linha já sumiu (outra aba, clique duplo).
  const { count } = await db.specialHours.deleteMany({ where: { id } })
  if (count === 0) return notFound

  revalidateSpecialHoursViews()
  return { success: true }
}
