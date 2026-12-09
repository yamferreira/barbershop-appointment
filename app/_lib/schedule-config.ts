import "server-only"

import { Prisma } from "../generated/prisma"
import { db } from "./prisma"
import {
  DEFAULT_OFFER_SETTINGS,
  DEFAULT_WEEKLY_HOURS,
  type DayHours,
  isMinNotice,
  isSlotStep,
  type PublicSchedule,
  type Weekday,
} from "./schedule-engine"
import { getPublicSpecialHours } from "./special-hours-store"
import { getPublicTimeBlocks } from "./time-block-store"
import { getBarbershopTodayKey } from "./timezone"

/**
 * Horário de funcionamento e ajustes da oferta, como o banco guarda.
 *
 * Server-only e fora de "use server" de propósito: não é endpoint. A home lê
 * isto no servidor e passa ao booking-flow por props, e as actions de
 * agendamento leem direto. O que sai daqui é só número e booleano (dias,
 * abertura, fechamento, grade, agrupamento, antecedência, e os minutos e dias
 * dos bloqueios de horário, as datas e os minutos dos horários especiais),
 * nada de texto: o nome do bloqueio e o do horário especial ficam no banco.
 *
 * Linha que faltar volta para o padrão (o mesmo que a migração insere). Se as
 * tabelas nem existirem (código publicado antes da migração, erro P2021), o
 * padrão também vale, para a home não cair: o erro fica no log. A tabela de
 * bloqueios de horário tem o mesmo cuidado, à parte (`getPublicTimeBlocks`):
 * sem ela, a agenda segue sem bloqueios, mas com o horário de verdade. A de
 * horários especiais também (`getPublicSpecialHours`).
 */
export const getScheduleConfig = async (): Promise<PublicSchedule> => {
  try {
    // Uma rodada só: os quatro em paralelo.
    const todayKey = getBarbershopTodayKey()
    const [rows, settings, timeBlocks, specialHours] = await Promise.all([
      db.businessHours.findMany({
        select: {
          weekday: true,
          isOpen: true,
          openMinute: true,
          closeMinute: true,
        },
      }),
      db.scheduleSettings.findUnique({
        where: { id: 1 },
        select: {
          slotStepMinutes: true,
          smartGrouping: true,
          minNoticeMinutes: true,
        },
      }),
      getPublicTimeBlocks(todayKey),
      getPublicSpecialHours(todayKey),
    ])

    const weeklyHours: DayHours[] = DEFAULT_WEEKLY_HOURS.map((fallback) => {
      const row = rows.find((day) => day.weekday === fallback.weekday)
      return row
        ? {
            weekday: row.weekday as Weekday,
            isOpen: row.isOpen,
            openMinute: row.openMinute,
            closeMinute: row.closeMinute,
          }
        : { ...fallback }
    })

    return {
      weeklyHours,
      settings: {
        slotStepMinutes: isSlotStep(settings?.slotStepMinutes)
          ? settings.slotStepMinutes
          : DEFAULT_OFFER_SETTINGS.slotStepMinutes,
        smartGrouping:
          settings?.smartGrouping ?? DEFAULT_OFFER_SETTINGS.smartGrouping,
        minNoticeMinutes: isMinNotice(settings?.minNoticeMinutes)
          ? settings.minNoticeMinutes
          : DEFAULT_OFFER_SETTINGS.minNoticeMinutes,
      },
      timeBlocks,
      specialHours,
    }
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2021"
    ) {
      console.error(
        "Tabelas de horário ausentes (migração schedule_engine não aplicada?). Usando o horário padrão.",
        error,
      )
      return {
        weeklyHours: DEFAULT_WEEKLY_HOURS.map((day) => ({ ...day })),
        settings: { ...DEFAULT_OFFER_SETTINGS },
        timeBlocks: [],
        specialHours: [],
      }
    }
    throw error
  }
}
