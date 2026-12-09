import { getBarbershopDayKey, isDayKey } from "./timezone"

/**
 * Ocupação da agenda numa janela de dias, para o fluxo de agendamento montar
 * os horários sem ir ao servidor a cada dia tocado.
 *
 * Tudo aqui é puro (sem banco e sem relógio próprio) e roda nos dois lados:
 * o servidor valida a janela pedida e o navegador decide se já tem os dados
 * de um dia ou se precisa mostrar "carregando".
 */

/** Dias de uma janela carregada pelo cliente: hoje até +60. */
export const OCCUPANCY_WINDOW_DAYS = 60

/** Maior janela que a action aceita (com folga sobre a do cliente). */
export const MAX_OCCUPANCY_DAYS = 62

/** Só o intervalo ocupado: nada de nome, telefone ou serviço. */
export interface OccupiedSlot {
  barberId: string
  date: Date
  durationMinutes: number
}

/** Janela [from, to): `to` é exclusivo. Chaves "yyyy-MM-dd". */
export interface OccupancyRange {
  from: string
  to: string
}

export interface OccupancyWindow extends OccupancyRange {
  bookings: OccupiedSlot[]
}

/** Soma dias a uma chave de dia, sem depender do fuso de quem executa. */
export const addDaysToKey = (dayKey: string, days: number) => {
  const [year, month, day] = dayKey.split("-").map(Number)
  return new Date(Date.UTC(year, month - 1, day + days))
    .toISOString()
    .slice(0, 10)
}

const daysBetween = (from: string, to: string) =>
  Math.round(
    (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) /
      86_400_000,
  )

/**
 * Valida a janela pedida à action pública. Recusa chave inválida, janela
 * vazia ou invertida, janela inteira no passado e janela maior que
 * `MAX_OCCUPANCY_DAYS`. Um começo antes de hoje é puxado para hoje: dia
 * passado não tem horário a oferecer e não precisa sair do servidor.
 */
export const validateOccupancyRange = (
  range: unknown,
  todayKey: string,
): { ok: true; range: OccupancyRange } | { ok: false } => {
  if (typeof range !== "object" || range === null) return { ok: false }
  const { from, to } = range as Record<string, unknown>
  if (!isDayKey(from) || !isDayKey(to)) return { ok: false }
  if (to <= from) return { ok: false }
  if (to <= todayKey) return { ok: false }
  if (daysBetween(from, to) > MAX_OCCUPANCY_DAYS) return { ok: false }
  return { ok: true, range: { from: from < todayKey ? todayKey : from, to } }
}

/**
 * Janela a carregar para mostrar `dayKey`: do começo do mês dele (ou de hoje,
 * o que vier depois) até +60 dias. Cobre o mês inteiro do dia tocado e o
 * seguinte, então navegar um mês para a frente costuma não pedir nada.
 */
export const windowForDay = (
  dayKey: string,
  todayKey: string,
): OccupancyRange => {
  const monthStart = `${dayKey.slice(0, 7)}-01`
  const from = monthStart < todayKey ? todayKey : monthStart
  return { from, to: addDaysToKey(from, OCCUPANCY_WINDOW_DAYS) }
}

export const coversDay = (range: OccupancyRange | null, dayKey: string) =>
  range !== null && range.from <= dayKey && dayKey < range.to

/** Janela carregada que cobre o dia, ou `null`. */
export const findWindowForDay = (
  windows: readonly OccupancyWindow[],
  dayKey: string,
) => windows.find((window) => coversDay(window, dayKey)) ?? null

/**
 * Agendamentos do dia, ou `null` quando a janela carregada não cobre esse
 * dia. `null` quer dizer "carregando": quem monta os horários não pode
 * tratá-lo como "tudo livre".
 */
export const occupancyForDay = (
  window: OccupancyWindow | null,
  dayKey: string,
): OccupiedSlot[] | null => {
  if (!window || !coversDay(window, dayKey)) return null
  return window.bookings.filter(
    (booking) => getBarbershopDayKey(booking.date) === dayKey,
  )
}

/**
 * Guarda de "só a última resposta vale": cada pedido ganha um número, e uma
 * resposta só é aplicada se ainda for a do último pedido. Respostas que
 * chegam fora de ordem (o mês de antes respondendo depois do mês de agora)
 * são descartadas.
 */
export const createLatestRequestGuard = () => {
  let latest = 0
  return {
    next: () => ++latest,
    isLatest: (id: number) => id === latest,
    /** Invalida o que estiver em voo, sem abrir pedido novo. */
    cancel: () => {
      latest += 1
    },
  }
}
