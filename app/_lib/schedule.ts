import { addMinutes } from "date-fns"

// O horário de funcionamento (dias, abertura, fechamento) e a oferta de
// horários moram em `schedule-engine.ts`, configuráveis em /admin/horarios.

/**
 * Um agendamento ocupa o intervalo [date, date + duração do serviço).
 */
export const getBookingEnd = (date: Date, durationMinutes: number): Date =>
  addMinutes(date, durationMinutes)

/** Duração em texto curto: 5min, 15min, 1h, 1h05, 1h20. */
export const formatDuration = (minutes: number) => {
  const hours = Math.floor(minutes / 60)
  const mins = minutes % 60
  if (hours === 0) return `${mins}min`
  if (mins === 0) return `${hours}h`
  return `${hours}h${String(mins).padStart(2, "0")}`
}

/**
 * Quantos agendamentos futuros e não cancelados um mesmo telefone (ou, logado,
 * a mesma conta) pode ter ao mesmo tempo. Segura quem reserva a agenda inteira
 * de uma vez, de propósito ou por engano, sem atrapalhar quem marca o corte do
 * mês que vem e o do outro.
 */
export const MAX_ACTIVE_BOOKINGS_PER_PHONE = 3
