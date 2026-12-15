/**
 * Limite de agendamentos futuros e não cancelados, por tipo de quem agenda.
 * Um lugar só para os números e as mensagens: o servidor (`createBooking`), a
 * tela (`booking-flow`) e os testes importam daqui. Sem banco de propósito,
 * para o navegador poder importar.
 *
 * - Visitante (sem login): 1. É um incentivo para entrar com o Google, não
 *   uma proteção contra abuso: o visitante é reconhecido SÓ pelos links que o
 *   aparelho guarda (nunca pelo telefone, para a recusa não revelar que um
 *   número tem agendamento), e limpar o navegador passa por cima.
 * - Conta de CLIENTE: 4.
 * - Conta de BARBEIRO: sem limite (marca horário para os clientes). E o que
 *   ele marca não conta no limite de ninguém.
 */

export const MAX_ACTIVE_BOOKINGS_GUEST = 1
export const MAX_ACTIVE_BOOKINGS_USER = 4

/** Recusa do visitante no limite; a tela mostra junto o botão do Google. */
export const GUEST_BOOKING_LIMIT_MESSAGE =
  "Faça login para conseguir fazer mais agendamentos no seu perfil"

/**
 * Recusa da conta no limite. Neutra: não pede login (já tem) nem manda falar
 * com a barbearia. O link do menu se chama "Agendamentos" (sidebar-sheet).
 */
export const USER_BOOKING_LIMIT_MESSAGE = `Você já tem ${MAX_ACTIVE_BOOKINGS_USER} agendamentos futuros. Para marcar outro, cancele um deles em Agendamentos, no menu, ou aguarde o próximo passar.`
