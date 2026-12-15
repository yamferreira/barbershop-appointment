import { getBookingEnd } from "./schedule"
import { formatInBarbershopTz } from "./timezone"

/**
 * Ordem de exibição dos serviços de um agendamento.
 *
 * `BookingService` não guarda a ordem em que o cliente marcou (a lista é um
 * conjunto), então a tela ordena pelo catálogo da barbearia: os serviços saem
 * na ordem definida pelo barbeiro em /admin/servicos, e o mesmo agendamento
 * sempre aparece igual em todas as telas.
 */
export const serviceDisplayOrder = {
  orderBy: { service: { position: "asc" } },
} as const

/**
 * Nomes dos serviços numa linha só: "Corte de Cabelo + Barba".
 *
 * Um agendamento pode ter vários serviços, então mostrar só o primeiro
 * subnotifica o que o cliente marcou.
 */
export const formatServiceNames = (services: { service: { name: string } }[]) =>
  services.map(({ service }) => service.name).join(" + ")

/**
 * Fim do agendamento em "HH:mm" de São Paulo, para exibir junto do início.
 *
 * Com vários serviços o horário de início sozinho engana: 09:00 pode terminar
 * 09:30 ou 11:00 dependendo do que foi marcado.
 */
export const formatBookingEnd = (date: Date, durationMinutes: number) =>
  formatInBarbershopTz(getBookingEnd(date, durationMinutes), "HH:mm")

/** Nome que aparece quando o agendamento não tem nenhum. */
export const NO_CLIENT_NAME = "Cliente sem nome"

/**
 * Nome do cliente de um agendamento, como as telas e o feed mostram.
 *
 * Regra de sempre: o nome da conta (`user.name`) vence o digitado
 * (`guestName`), que só existe no agendamento de visitante. A exceção é o
 * agendamento feito pela conta de um BARBEIRO: ele marca horário para
 * clientes que não têm conta, então o nome digitado (ou, sem ele, o da
 * própria conta, gravado pelo `createBooking`) é o que vale.
 *
 * `null` quando não há nome: quem chama escolhe o texto (`NO_CLIENT_NAME` no
 * admin e no feed; nada na página do link).
 */
export const bookingClientName = (booking: {
  guestName: string | null
  user: { name: string | null; role?: string } | null
}) => {
  const typed = booking.guestName?.trim() || null
  const account = booking.user?.name?.trim() || null
  return booking.user?.role === "BARBEIRO"
    ? (typed ?? account)
    : (account ?? typed)
}

/** Preço em reais: "R$ 45,00". */
export const formatPrice = (price: number) =>
  Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(
    price,
  )

/** "Segunda-feira, 1 de março", no fuso da barbearia. */
export const formatBookingDay = (date: Date) => {
  const text = formatInBarbershopTz(date, "EEEE, d 'de' MMMM")
  return text.charAt(0).toUpperCase() + text.slice(1)
}
