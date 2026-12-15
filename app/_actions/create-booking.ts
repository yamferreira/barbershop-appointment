"use server"

import { revalidatePath } from "next/cache"
import { Prisma } from "../generated/prisma"
import { findBlockForBarber } from "../_lib/blocked-dates"
import { formatPhone, isValidPhone, normalizePhone } from "../_lib/phone"
import { db } from "../_lib/prisma"
import { MAX_ACTIVE_BOOKINGS_PER_PHONE } from "../_lib/schedule"
import {
  checkBookableSlot,
  lockBarberDay,
  SlotUnavailable,
} from "../_lib/booking-slot"
import { getScheduleConfig } from "../_lib/schedule-config"
import { calculateBookingTotals } from "../_lib/booking-totals"
import { auth } from "../_lib/auth-config"
import { sanitizeGuestName } from "../_lib/guest-name"
import { generateBookingAccessToken } from "../_lib/booking-token"

/**
 * Mensagem de limite conforme quem pede. Convidado não tem tela de
 * agendamentos para cancelar, então o caminho é a barbearia; logado pode
 * cancelar um pelo menu. O telefone da barbearia entra quando existe.
 *
 * Fica local porque arquivo "use server" só pode exportar funções async.
 */
const getBookingLimitMessage = async (isLoggedIn: boolean) => {
  const barbershop = await db.barbershop.findFirst({ select: { phone: true } })
  const barbershopPhone = barbershop?.phone.find((p) => p.trim())
  const contact = barbershopPhone
    ? ` Telefone: ${formatPhone(barbershopPhone)}.`
    : ""

  if (isLoggedIn) {
    // O link do menu se chama "Agendamentos" (sidebar-sheet), é por esse
    // nome que o cliente vai procurar.
    return `Você já tem ${MAX_ACTIVE_BOOKINGS_PER_PHONE} agendamentos futuros. Para marcar outro, cancele um em Agendamentos, no menu, ou fale com a barbearia.${contact}`
  }
  return `Este telefone já tem ${MAX_ACTIVE_BOOKINGS_PER_PHONE} agendamentos futuros. Para marcar outro, fale com a barbearia.${contact}`
}

/** Erro de negócio que aborta a transação sem virar exceção para o client. */
class BookingLimitReached extends Error {}

interface CreateBookingParams {
  serviceIds: string[]
  barberId: string
  date: Date
  /**
   * Nome de quem será atendido. Obrigatório sem login; ignorado para CLIENTE
   * logado (vale o nome da conta); opcional para BARBEIRO (vazio = nome da
   * conta dele).
   */
  guestName?: string
  /**
   * Aceita com ou sem máscara. Obrigatório para todos, menos para BARBEIRO
   * logado, que pode deixar vazio (aí nenhum telefone é gravado).
   */
  phone?: string
}

/**
 * Recusa porque o horário não está mais livre (outro cliente agendou antes,
 * bloqueio, fechamento): o cliente atualiza a ocupação e pede outro horário.
 */
const slotUnavailable = (message: string) => ({
  success: false as const,
  code: "SLOT_UNAVAILABLE" as const,
  message,
})

export const createBooking = async (params: CreateBookingParams) => {
  // Validações que não precisam do banco.
  const phone =
    typeof params.phone === "string" ? normalizePhone(params.phone) : ""
  const isValidDate =
    params.date instanceof Date && !Number.isNaN(params.date.getTime())
  const isFutureDate = isValidDate && params.date > new Date()
  // Repetir o mesmo serviço não muda nada para o cliente e a chave composta de
  // BookingService recusaria a segunda linha, então o pedido é normalizado.
  const serviceIds = Array.isArray(params.serviceIds)
    ? [...new Set(params.serviceIds)]
    : []
  const barberId =
    typeof params.barberId === "string" ? params.barberId : undefined

  // Leituras independentes entre si, numa rodada só (antes eram seis idas em
  // sequência). Cada uma só roda se a entrada dela é válida; os resultados são
  // conferidos abaixo NA MESMA ORDEM de antes, então a mensagem de recusa para
  // cada entrada continua a mesma. A transação, as travas e a checagem final
  // lá dentro não mudam.
  const [session, barber, blockedDate, services, schedule] = await Promise.all([
    auth(),
    // `barberId` vem do client, então não dá para confiar nele: precisa
    // existir e estar ativo. Fora isso, qualquer id inventado cairia
    // direto na FK.
    barberId
      ? db.barber.findUnique({
          where: { id: barberId },
          select: { id: true, active: true },
        })
      : null,
    barberId && isFutureDate ? findBlockForBarber(params.date, barberId) : null,
    // Só serviços ativos: a tela do cliente já esconde os inativos, mas ela
    // pode ter sido carregada antes de o barbeiro desativar um, e o id vem
    // do client.
    serviceIds.length > 0
      ? db.barbershopService.findMany({
          where: { id: { in: serviceIds }, active: true },
          select: {
            id: true,
            durationMinutes: true,
            includedInOthers: true,
            price: true,
          },
        })
      : [],
    isFutureDate ? getScheduleConfig() : null,
  ])

  let guestName: string | undefined
  // Quem agenda é a conta de um barbeiro: a role vem da sessão, lida no banco
  // pelo next-auth (`strategy: "database"`), nunca de algo que o navegador
  // mande. Ele marca horário para si ou para clientes sem conta, então nome e
  // telefone são opcionais só para ele.
  const isBarberAccount = session?.user?.role === "BARBEIRO"

  if (isBarberAccount) {
    // Sem nome digitado, fica o da própria conta. Mesma limpeza do nome de
    // visitante: os dois vão para o admin e para o feed .ics.
    guestName =
      sanitizeGuestName(params.guestName) ||
      sanitizeGuestName(session?.user?.name) ||
      undefined
  } else if (!session?.user) {
    // Aparado, sem controle/quebra de linha e com no máximo 80 caracteres:
    // o nome vai para o admin e para o feed .ics dos barbeiros.
    guestName = sanitizeGuestName(params.guestName)
    if (!guestName) {
      return {
        success: false as const,
        message: "Informe seu nome para agendar sem login.",
      }
    }
  }

  // Telefone obrigatório em todo agendamento, de convidado ou de usuário
  // logado: é por ele que a barbearia confirma ou remarca o horário. O client
  // já valida com a mesma regra, mas é aqui que ela vale. Grava só dígitos.
  // A exceção é o barbeiro: vazio passa (e nada é gravado), mas um número
  // preenchido tem de ser válido como o de qualquer um.
  const skipPhone = isBarberAccount && phone === ""
  if (!skipPhone && !isValidPhone(phone)) {
    return {
      success: false as const,
      message: "Informe um telefone válido com DDD.",
    }
  }

  // O client só desabilita dias anteriores a hoje, e a data vem dele: sem esta
  // checagem dava para reservar ontem, ou hoje num horário que já passou.
  if (!isValidDate) {
    return {
      success: false as const,
      message: "Data inválida. Escolha o dia e o horário de novo.",
    }
  }
  if (!isFutureDate || !schedule) {
    return {
      success: false as const,
      message: "Esse horário já passou. Escolha uma data e hora futuras.",
    }
  }

  if (!barber || !barber.active) {
    return {
      success: false as const,
      message: "Barbeiro não encontrado.",
    }
  }

  // Sem o motivo do bloqueio: é texto livre do barbeiro (folga, viagem...),
  // como o nome do bloqueio de horário em `validateSlot`.
  if (blockedDate) {
    return slotUnavailable("Dia indisponível")
  }

  if (serviceIds.length === 0) {
    return {
      success: false as const,
      message: "Selecione pelo menos um serviço.",
    }
  }

  // `findMany` devolve só o que existe e está ativo: se veio menos do que foi
  // pedido, algum id é inválido ou foi desativado, e o agendamento não pode
  // ser criado pela metade.
  if (services.length !== serviceIds.length) {
    return {
      success: false as const,
      message:
        "Algum serviço escolhido não está mais disponível. Atualize a página e escolha de novo.",
    }
  }

  // Recalculada aqui, a partir dos serviços do banco, com a mesma regra da
  // tela (`calculateBookingTotals`). O cliente nunca manda a duração. O valor
  // vira o snapshot `Booking.durationMinutes`.
  const { durationMinutes: totalDurationMinutes } = calculateBookingTotals(
    services.map((service) => ({
      durationMinutes: service.durationMinutes,
      includedInOthers: service.includedInOthers,
      price: Number(service.price),
    })),
  )

  // Integridade do horário: dia aberto, dentro do expediente, início em
  // múltiplo de 5 e sem sobrepor outro agendamento do barbeiro (o índice
  // único parcial só pega o mesmo início exato; um agendamento ocupa um
  // intervalo) nem um bloqueio de horário dele ou da barbearia (almoço): o
  // cliente nunca grava por cima, a confirmação é só do admin. A duração
  // usada é a recalculada acima. Grade, agrupamento e antecedência são só da tela: o servidor
  // não os confere, para não recusar quem viu a oferta um instante antes de
  // ela mudar.
  //
  // Esta primeira passada só recusa cedo o que já está errado; a que vale é a
  // de dentro da transação, depois da trava. Depende da duração, então fica
  // depois da rodada de leituras.
  const slot = await checkBookableSlot({
    barberId: barber.id,
    start: params.date,
    durationMinutes: totalDurationMinutes,
    schedule,
  })
  if (!slot.ok) {
    return slotUnavailable(slot.message)
  }

  const userId = session?.user?.id as string | undefined
  // Link privado do agendamento (ver e cancelar sem conta). Gerado para todos,
  // com ou sem login: também serve para o calendário e para compartilhar.
  const accessToken = generateBookingAccessToken()

  try {
    // Contagem e criação na mesma transação, serializadas por advisory lock.
    // Só a transação não bastaria: no READ COMMITTED padrão do Postgres, dois
    // pedidos simultâneos do mesmo telefone contariam 2 cada um e criariam o
    // 3º e o 4º. O `pg_advisory_xact_lock` faz o segundo esperar o primeiro
    // commitar antes de contar. É por transação (solta no COMMIT/ROLLBACK),
    // então funciona atrás do PgBouncer em transaction mode.
    //
    // Chave de dois inteiros para separar os espaços: 1 = telefone,
    // 2 = conta. A ordem é sempre telefone e depois conta, então duas
    // transações nunca esperam uma pela outra em ciclo.
    await db.$transaction(async (tx) => {
      // Sem telefone (só o barbeiro chega aqui assim) não há o que travar nem
      // contar por número: a conta, logo abaixo, continua valendo.
      if (!skipPhone) {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(1, hashtext(${phone}))`
      }
      if (userId) {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(2, hashtext(${userId}))`
      }

      // Logado conta pelo telefone OU pela conta: trocar de número não
      // libera mais vagas, e o mesmo número em outra conta também conta.
      // Sem telefone o filtro por número sai inteiro: `guestPhone: null`
      // casaria com todo agendamento sem número, de qualquer pessoa.
      const activeCount = await tx.booking.count({
        where: {
          date: { gt: new Date() },
          status: { not: "CANCELADO" },
          OR: [
            ...(skipPhone ? [] : [{ guestPhone: phone }]),
            ...(userId ? [{ userId }] : []),
          ],
        },
      })
      if (activeCount >= MAX_ACTIVE_BOOKINGS_PER_PHONE) {
        throw new BookingLimitReached()
      }

      // Agenda do barbeiro no dia: trava e checa de novo, com o mesmo `tx`.
      // Vem depois das travas de telefone e conta, sempre nessa ordem, então
      // duas transações nunca esperam uma pela outra em ciclo.
      await lockBarberDay(tx, barber.id, params.date)
      const recheck = await checkBookableSlot({
        barberId: barber.id,
        start: params.date,
        durationMinutes: totalDurationMinutes,
        client: tx,
        schedule,
      })
      if (!recheck.ok) throw new SlotUnavailable(recheck.message)

      await tx.booking.create({
        data: {
          date: params.date,
          barberId: barber.id,
          durationMinutes: totalDurationMinutes,
          userId,
          guestName,
          // `guestPhone` é nome histórico: a coluna nasceu para o agendamento
          // sem login, mas hoje guarda o telefone de TODO agendamento, inclusive
          // de usuário logado. Não foi renomeada para não exigir migração.
          guestPhone: skipPhone ? null : phone,
          accessToken,
          services: {
            create: serviceIds.map((serviceId) => ({ serviceId })),
          },
          // Coluna antiga, ainda NOT NULL até a migração que a remove. Nenhuma
          // tela lê mais `booking.service` — todas passaram para
          // `booking.services` —, então isso aqui é só para satisfazer a coluna
          // enquanto ela existe, e sai junto com ela.
          serviceId: serviceIds[0],
        },
      })
    })
  } catch (error) {
    if (error instanceof SlotUnavailable) {
      return slotUnavailable(error.message)
    }
    if (error instanceof BookingLimitReached) {
      return {
        success: false as const,
        code: "BOOKING_LIMIT" as const,
        message: await getBookingLimitMessage(Boolean(userId)),
      }
    }
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002" &&
      // Colisão do token (256 bits: não acontece na prática) não é horário
      // ocupado; segue como erro.
      !String(error.meta?.target ?? "").includes("accessToken")
    ) {
      return slotUnavailable(
        "Esse horário acabou de ser reservado. Escolha outro horário.",
      )
    }
    throw error
  }

  // A home mostra os agendamentos do usuário logado no topo, e /bookings a
  // lista completa: com isso o card aparece sem recarregar a página.
  revalidatePath("/")
  revalidatePath("/bookings")
  // O token só sai aqui, na resposta para quem acabou de criar: é o link
  // privado dele. Nenhuma outra action pública o devolve.
  return { success: true as const, accessToken }
}
