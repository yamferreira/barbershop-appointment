"use server"

import { revalidatePath } from "next/cache"
import { z } from "zod"
import { Prisma } from "@/app/generated/prisma"
import { requireBarbeiro } from "@/app/_lib/auth"
import { dayKeyToDateOnly } from "@/app/_lib/date-only"
import {
  formatBookingEnd,
  formatServiceNames,
  serviceDisplayOrder,
  bookingClientName,
  NO_CLIENT_NAME,
} from "@/app/_lib/booking-display"
import { sanitizeGuestName } from "@/app/_lib/guest-name"
import { db } from "@/app/_lib/prisma"
import { toDayIntervals } from "@/app/_lib/schedule-engine"
import { toPublicTimeBlock } from "@/app/_lib/time-block-store"
import {
  DEFAULT_TIME_BLOCK_NAME,
  intervalsOverlap,
  type PublicTimeBlock,
  timeBlockAppliesOn,
  type TimeBlockInputError,
  validateTimeBlockRule,
} from "@/app/_lib/time-blocks"
import {
  formatInBarbershopTz,
  getBarbershopDayKey,
  getBarbershopDayRange,
  getBarbershopTodayKey,
  isDayKey,
} from "@/app/_lib/timezone"

export interface ConflictingBooking {
  id: string
  clientName: string
  /** Barbeiro do agendamento, para o aviso de bloqueio da barbearia inteira. */
  barberName: string
  /** Todos os serviços do agendamento, já concatenados para exibição. */
  serviceNames: string
  /** `Booking.guestPhone` (nome histórico: vale para todo agendamento). */
  phone: string | null
  time: string
}

type BlockDateResult =
  | { success: true }
  | { success: false; needsConfirmation: true; bookings: ConflictingBooking[] }
  | { success: false; needsConfirmation: false; message: string }

/**
 * Agendamentos ativos no dia. `barberId` restringe a um barbeiro (bloqueio
 * individual); sem ele, lista os de todos (bloqueio da barbearia inteira).
 *
 * Não exportado de propósito: toda função exportada de um arquivo
 * "use server" vira server action chamável por qualquer um, e esta não checa
 * permissão — devolveria nome e telefone dos clientes do dia. Só `blockDate`,
 * que já exige barbeiro, chama isto.
 */
const getBookingsOnDate = async (
  day: string,
  barberId?: string,
): Promise<ConflictingBooking[]> => {
  const { start, end } = getBarbershopDayRange(day)
  const bookings = await db.booking.findMany({
    where: {
      ...(barberId && { barberId }),
      date: { gte: start, lt: end },
      status: { not: "CANCELADO" },
    },
    include: {
      services: { include: { service: true }, ...serviceDisplayOrder },
      user: true,
      barber: { select: { name: true } },
    },
    orderBy: {
      date: "asc",
    },
  })

  // Sem faixa de horário aqui de propósito: o aviso de bloqueio responde "quem
  // já está marcado nesse dia", não quanto tempo cada um ocupa.
  return bookings.map((booking) => ({
    id: booking.id,
    clientName: bookingClientName(booking) ?? NO_CLIENT_NAME,
    barberName: booking.barber.name,
    serviceNames: formatServiceNames(booking.services),
    phone: booking.guestPhone,
    time: formatInBarbershopTz(booking.date, "HH:mm"),
  }))
}

/**
 * `barberId` nulo bloqueia a barbearia inteira; preenchido, só aquele
 * barbeiro. `day` é o dia do calendário, "yyyy-MM-dd".
 */
export const blockDate = async (
  day: string,
  reason?: string,
  confirmed?: boolean,
  barberId?: string | null,
): Promise<BlockDateResult> => {
  await requireBarbeiro()

  if (!isDayKey(day)) {
    return {
      success: false,
      needsConfirmation: false,
      message: "Data inválida.",
    }
  }

  const blockedDay = dayKeyToDateOnly(day)
  const scopeBarberId = barberId || null

  if (scopeBarberId) {
    const barber = await db.barber.findUnique({
      where: { id: scopeBarberId },
      select: { id: true },
    })
    if (!barber) {
      return {
        success: false,
        needsConfirmation: false,
        message: "Barbeiro não encontrado.",
      }
    }
  }

  // Um bloqueio da barbearia inteira já cobre qualquer barbeiro, então um
  // individual no mesmo dia seria redundante e é recusado. O contrário é
  // permitido: bloquear a barbearia com bloqueios individuais já existentes
  // mantém os dois, e desfazer o geral devolve os individuais.
  const existingBlock = await db.blockedDate.findFirst({
    where: {
      date: blockedDay,
      OR: scopeBarberId
        ? [{ barberId: null }, { barberId: scopeBarberId }]
        : [{ barberId: null }],
    },
  })

  if (existingBlock) {
    return {
      success: false,
      needsConfirmation: false,
      message:
        existingBlock.barberId === null
          ? "Esse dia já está bloqueado para a barbearia inteira."
          : "Esse dia já está bloqueado para esse barbeiro.",
    }
  }

  // Bloquear um dia com agendamentos ativos apenas avisa o barbeiro; nenhum
  // agendamento é cancelado ou alterado automaticamente. Avisar o cliente é
  // responsabilidade manual, fora do sistema.
  if (!confirmed) {
    // `Booking.date` é um instante, então a busca por conflito usa o
    // intervalo desse dia em São Paulo.
    const bookings = await getBookingsOnDate(day, scopeBarberId ?? undefined)
    if (bookings.length > 0) {
      return { success: false, needsConfirmation: true, bookings }
    }
  }

  try {
    await db.blockedDate.create({
      data: {
        date: blockedDay,
        barberId: scopeBarberId,
        reason: reason?.trim() || null,
      },
    })
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      return {
        success: false,
        needsConfirmation: false,
        message: "Esse dia já está bloqueado.",
      }
    }
    throw error
  }

  revalidatePath("/admin/bloqueios")

  return { success: true }
}

export const unblockDate = async (id: string) => {
  await requireBarbeiro()

  const blockedDate = await db.blockedDate.findUnique({
    where: { id },
  })

  if (!blockedDate) {
    return {
      success: false as const,
      message: "Bloqueio não encontrado.",
    }
  }

  await db.blockedDate.delete({
    where: { id },
  })

  revalidatePath("/admin/bloqueios")

  return { success: true as const }
}

// ---------------------------------------------------------------------------
// Bloqueio de horário (almoço, por exemplo)
// ---------------------------------------------------------------------------

/** Agendamento futuro que cai dentro do bloqueio, para o aviso. */
export interface TimeBlockConflict {
  id: string
  clientName: string
  barberName: string
  serviceNames: string
  /** `Booking.guestPhone` (nome histórico: vale para todo agendamento). */
  phone: string | null
  /** "sáb., 05/12" */
  dayLabel: string
  /** "11:45–12:15" */
  time: string
}

type SaveTimeBlockResult =
  | { success: true }
  | { success: false; needsConfirmation: true; bookings: TimeBlockConflict[] }
  | { success: false; needsConfirmation: false; message: string }

// Tudo vem do client, então nada aqui é confiado. Os limites de minuto, dia
// e validade são os dos CHECKs da migração `time_block`, conferidos em
// `validateTimeBlockRule`, para o erro sair como mensagem e não como exceção
// do banco.
const timeBlockSchema = z.object({
  id: z.string().min(1).optional(),
  name: z.string().max(200),
  startMinute: z.number(),
  endMinute: z.number(),
  kind: z.enum(["single", "weekly"]),
  date: z.string().nullable(),
  weekdays: z.array(z.number()).max(7),
  validFrom: z.string().nullable(),
  validUntil: z.string().nullable(),
  active: z.boolean(),
  barberId: z.string().nullable(),
})

export type TimeBlockInput = z.infer<typeof timeBlockSchema>

const ruleErrorMessage: Record<TimeBlockInputError, string> = {
  INVALID_RANGE: "O fim do bloqueio precisa ser depois do início.",
  NOT_ON_5_MIN: "Use horários em múltiplos de 5 minutos (12:00, 12:05...).",
  INVALID_KIND: "Escolha um dia, ou pelo menos um dia da semana para repetir.",
  INVALID_WEEKDAYS: "Dia da semana inválido.",
  INVALID_VALIDITY: "A data inicial precisa ser antes da data final.",
}

/**
 * A mesma limpeza do nome de cliente (sem controle nem quebra de linha, no
 * máximo 80 caracteres): o nome aparece no admin. Vazio vira "Almoço".
 */
const sanitizeTimeBlockName = (name: string) =>
  sanitizeGuestName(name) || DEFAULT_TIME_BLOCK_NAME

/**
 * Telas que mostram ou usam os bloqueios de horário. Não há cache com tags
 * neste projeto: a home lê a agenda a cada pedido (`getScheduleConfig`), e
 * o `revalidatePath` cobre o cache do roteador de quem estiver com elas
 * abertas.
 */
const revalidateTimeBlockViews = () => {
  revalidatePath("/")
  revalidatePath("/admin")
  revalidatePath("/admin/agendamentos")
  revalidatePath("/admin/bloqueios")
}

const invalid = (message: string): SaveTimeBlockResult => ({
  success: false,
  needsConfirmation: false,
  message,
})

const coversBooking = (
  rule: PublicTimeBlock,
  booking: { barberId: string; date: Date; durationMinutes: number },
) => {
  if (rule.barberId !== null && rule.barberId !== booking.barberId) return false
  const dayKey = getBarbershopDayKey(booking.date)
  if (!timeBlockAppliesOn(rule, dayKey)) return false
  const [interval] = toDayIntervals([booking], dayKey)
  return intervalsOverlap(interval, {
    start: rule.startMinute,
    end: rule.endMinute,
  })
}

/**
 * Agendamentos confirmados e futuros que o bloqueio novo cobre e que a versão
 * anterior (ao editar um ativo) ainda não cobria: avisar de novo sobre os
 * mesmos faria o aviso aparecer até numa troca de nome.
 *
 * Não exportado de propósito: todo export de um arquivo "use server" vira
 * endpoint público, e isto devolve nome e telefone de clientes. Só
 * `saveTimeBlock`, que exige barbeiro, chama.
 */
const findTimeBlockConflicts = async (
  rule: PublicTimeBlock,
  previous: PublicTimeBlock | null,
): Promise<TimeBlockConflict[]> => {
  const now = new Date()
  // Recorte grosso no banco (período e barbeiro); dia da semana e faixa de
  // horário saem da mesma regra pura que a agenda usa.
  const from = rule.date ?? rule.validFrom
  const until = rule.date ?? rule.validUntil
  const fromInstant = from ? getBarbershopDayRange(from).start : now
  const bookings = await db.booking.findMany({
    where: {
      status: "CONFIRMADO",
      date: {
        gt: fromInstant > now ? fromInstant : now,
        ...(until && { lt: getBarbershopDayRange(until).end }),
      },
      ...(rule.barberId && { barberId: rule.barberId }),
    },
    include: {
      services: { include: { service: true }, ...serviceDisplayOrder },
      user: true,
      barber: { select: { name: true } },
    },
    orderBy: { date: "asc" },
  })

  return bookings
    .filter(
      (booking) =>
        coversBooking(rule, booking) &&
        !(previous && coversBooking(previous, booking)),
    )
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
 * Cria (sem `id`) ou edita (com `id`) um bloqueio de horário.
 *
 * Se o bloqueio cair sobre agendamentos confirmados e futuros, a primeira
 * chamada não grava e devolve a lista (cliente, dia, horário) para o aviso.
 * Com `confirmed`, grava mesmo assim. Nada é cancelado: os agendamentos
 * continuam valendo, e avisar o cliente é com o barbeiro, por fora do
 * sistema (a mesma regra do bloqueio de dia).
 */
export const saveTimeBlock = async (
  input: unknown,
  confirmed?: boolean,
): Promise<SaveTimeBlockResult> => {
  await requireBarbeiro()

  const parsed = timeBlockSchema.safeParse(input)
  if (!parsed.success) {
    return invalid("Bloqueio inválido. Confira os campos e tente de novo.")
  }
  const data = parsed.data
  const isSingle = data.kind === "single"

  const dayKeys = [data.date, data.validFrom, data.validUntil]
  if (dayKeys.some((key) => key !== null && !isDayKey(key))) {
    return invalid("Data inválida.")
  }
  if (isSingle && data.date === null) {
    return invalid("Escolha o dia do bloqueio.")
  }

  const rule: PublicTimeBlock = {
    barberId: data.barberId || null,
    startMinute: data.startMinute,
    endMinute: data.endMinute,
    date: isSingle ? data.date : null,
    weekdays: isSingle ? [] : [...new Set(data.weekdays)].sort((a, b) => a - b),
    validFrom: isSingle ? null : data.validFrom,
    validUntil: isSingle ? null : data.validUntil,
  }

  const ruleError = validateTimeBlockRule(rule)
  if (ruleError) return invalid(ruleErrorMessage[ruleError])

  const existing = data.id
    ? await db.timeBlock.findUnique({ where: { id: data.id } })
    : null
  if (data.id && !existing) return invalid("Bloqueio não encontrado.")

  // Só ao criar: um bloqueio antigo continua editável (para desativar ou
  // renomear) mesmo depois de a data dele passar.
  const todayKey = getBarbershopTodayKey()
  if (!existing && rule.date !== null && rule.date < todayKey) {
    return invalid("Esse dia já passou. Escolha hoje ou uma data futura.")
  }
  if (!existing && rule.validUntil !== null && rule.validUntil < todayKey) {
    return invalid("A data final já passou.")
  }

  if (rule.barberId) {
    const barber = await db.barber.findUnique({
      where: { id: rule.barberId },
      select: { id: true },
    })
    if (!barber) return invalid("Barbeiro não encontrado.")
  }

  if (!confirmed && data.active) {
    const previous =
      existing && existing.active ? toPublicTimeBlock(existing) : null
    const conflicts = await findTimeBlockConflicts(rule, previous)
    if (conflicts.length > 0) {
      return { success: false, needsConfirmation: true, bookings: conflicts }
    }
  }

  const values = {
    name: sanitizeTimeBlockName(data.name),
    startMinute: rule.startMinute,
    endMinute: rule.endMinute,
    date: rule.date ? dayKeyToDateOnly(rule.date) : null,
    weekdays: rule.weekdays,
    validFrom: rule.validFrom ? dayKeyToDateOnly(rule.validFrom) : null,
    validUntil: rule.validUntil ? dayKeyToDateOnly(rule.validUntil) : null,
    active: data.active,
    barberId: rule.barberId,
  }

  if (existing) {
    await db.timeBlock.update({ where: { id: existing.id }, data: values })
  } else {
    await db.timeBlock.create({ data: values })
  }

  revalidateTimeBlockViews()
  return { success: true }
}

export const deleteTimeBlock = async (id: string) => {
  await requireBarbeiro()

  if (typeof id !== "string" || !id) {
    return { success: false as const, message: "Bloqueio não encontrado." }
  }

  // `deleteMany` não lança quando a linha já sumiu (outra aba, clique duplo).
  const { count } = await db.timeBlock.deleteMany({ where: { id } })
  if (count === 0) {
    return { success: false as const, message: "Bloqueio não encontrado." }
  }

  revalidateTimeBlockViews()
  return { success: true as const }
}
