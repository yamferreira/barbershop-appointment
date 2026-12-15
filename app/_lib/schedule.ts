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
