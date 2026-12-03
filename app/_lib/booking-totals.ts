/**
 * Duração e preço de uma seleção de serviços. É a ÚNICA regra: a tela do
 * cliente (texto, resumo, preço e horários oferecidos) e a Server Action que
 * cria o agendamento usam esta função. O servidor recalcula a partir dos
 * serviços do banco; a duração nunca vem do cliente.
 *
 * Sem Prisma e sem `server-only`: o booking-flow importa isto.
 */

export interface BookingTotalsService {
  /** Tempo que ocupa sozinho, ou quando soma tempo com os outros. */
  durationMinutes: number
  /** Em reais. No servidor, converter o Decimal com `Number(...)`. */
  price: number
  /** "Não soma tempo quando combinado com outros serviços". */
  includedInOthers: boolean
}

export interface BookingTotals {
  durationMinutes: number
  totalPrice: number
}

/**
 * Duração:
 * - com pelo menos um serviço SEM a flag, soma só os sem a flag: os com flag
 *   (Sobrancelha, Relaxamento, Hidratação) cabem dentro do tempo dos outros;
 * - se TODOS têm a flag, soma todos (Sobrancelha + Relaxamento = 15 min).
 *
 * Preço: sempre a soma de todos, calculada em centavos para não acumular erro
 * de ponto flutuante (0,10 + 0,20).
 */
export const calculateBookingTotals = (
  services: readonly BookingTotalsService[],
): BookingTotals => {
  const timed = services.some((service) => !service.includedInOthers)
    ? services.filter((service) => !service.includedInOthers)
    : services

  const durationMinutes = timed.reduce(
    (sum, service) => sum + service.durationMinutes,
    0,
  )
  const totalCents = services.reduce(
    (sum, service) => sum + Math.round(service.price * 100),
    0,
  )

  return { durationMinutes, totalPrice: totalCents / 100 }
}
