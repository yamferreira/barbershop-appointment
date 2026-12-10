/**
 * Regras das ações do barbeiro sobre o status do agendamento. Sem banco: a
 * tela usa as mesmas funções para habilitar os botões, e o servidor as aplica
 * de verdade.
 */

type BookingStatusValue = "CONFIRMADO" | "CONCLUIDO" | "CANCELADO"

/**
 * Concluir só a partir do horário de início: um agendamento futuro marcado
 * como concluído sai das ações da agenda e continua ocupando o horário.
 */
export const canCompleteBooking = (
  booking: { status: BookingStatusValue; date: Date },
  now: Date,
) => booking.status === "CONFIRMADO" && booking.date.getTime() <= now.getTime()

/** Dica do botão Concluir enquanto o horário não chega. */
export const COMPLETE_AVAILABLE_HINT =
  "Disponível a partir do horário do agendamento"
