import "server-only"

import { auth } from "./auth-config"
import { isValidPhone, normalizePhone } from "./phone"
import { db } from "./prisma"

/**
 * Telefone do agendamento mais recente do usuário LOGADO que tenha número,
 * para pré-preencher o campo do próximo agendamento. Sem coluna nova no
 * `User`: o telefone mora no agendamento (`guestPhone`, nome histórico).
 *
 * Server-only e fora de "use server" de propósito: uma server action exportada
 * fica chamável por qualquer um. E o usuário vem da sessão, não de parâmetro,
 * para não existir caminho que entregue o telefone de outra pessoa.
 */
export const getLastBookingPhone = async () => {
  const session = await auth()
  const userId = session?.user?.id
  if (!userId) return null
  // A conta do barbeiro agenda para clientes diferentes: o último número dela
  // é o do cliente anterior, e o campo dele é opcional. Pré-preencher faria
  // gravar o telefone de outra pessoa sem ninguém ter digitado.
  if (session.user.role === "BARBEIRO") return null

  const booking = await db.booking.findFirst({
    where: { userId, guestPhone: { not: null } },
    orderBy: { createdAt: "desc" },
    select: { guestPhone: true },
  })
  if (!booking?.guestPhone) return null
  const digits = normalizePhone(booking.guestPhone)
  return isValidPhone(digits) ? digits : null
}
