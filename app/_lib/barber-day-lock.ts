import type { Prisma } from "../generated/prisma"
import { getBarbershopDayKey } from "./timezone"

/**
 * Serializa as gravações na agenda de um barbeiro num dia.
 *
 * Sem isto, dois pedidos simultâneos com inícios diferentes que se sobrepõem
 * (9:00 e 9:15, por exemplo) passariam os dois pela checagem de sobreposição
 * antes de qualquer um gravar: o índice único parcial só pega o mesmo início
 * exato. Com a trava, o segundo espera o primeiro commitar e, ao refazer a
 * checagem, já vê o agendamento dele.
 *
 * `pg_advisory_xact_lock` é por transação (solta no COMMIT/ROLLBACK), então
 * funciona atrás do PgBouncer em transaction mode; a de sessão não. A chave
 * de um argumento (bigint) fica num espaço separado das de dois inteiros que
 * `createBooking` usa para telefone e conta.
 *
 * Precisa rodar dentro de uma transação interativa, com o `tx` dela.
 *
 * Fora de `booking-slot.ts` (que é server-only) para os scripts de
 * manutenção usarem a mesma chave do app.
 */
export const lockBarberDay = async (
  tx: Prisma.TransactionClient,
  barberId: string,
  start: Date,
) => {
  const lockKey = `${barberId}:${getBarbershopDayKey(start)}`
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}::text))`
}
