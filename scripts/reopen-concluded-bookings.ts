/**
 * Reabre (CONCLUIDO → CONFIRMADO) agendamentos concluídos com horário FUTURO,
 * escolhidos pelo id: conserto de um "Concluir" clicado antes da hora.
 *
 *   npx ts-node -O '{"module":"commonjs"}' scripts/reopen-concluded-bookings.ts <id> [<id> ...]          # dry-run
 *   npx ts-node -O '{"module":"commonjs"}' scripts/reopen-concluded-bookings.ts <id> [<id> ...] --apply  # grava
 *
 * Sem `--apply` nada é gravado: só mostra cada agendamento e o que seria
 * feito.
 *
 * Em qualquer modo, antes de tudo, exporta as linhas pedidas (todas as
 * colunas) para backups/pre-reopen-concluded-<data>.json (pasta fora do git).
 *
 * Só reabre o que é CONCLUIDO, com início no futuro e sem outro agendamento
 * ativo do mesmo barbeiro no horário. A gravação usa a mesma regra da ação
 * "Reabrir" do admin (`reopenConcludedBooking`): trava da agenda do dia,
 * checagem de novo dentro da transação e status no where. Rodar de novo não
 * muda nada (o agendamento já não é CONCLUIDO).
 *
 * Nada de token, telefone completo ou dado de conta na saída: nome, os 4
 * últimos dígitos do telefone, horário e serviços.
 */
import { existsSync, mkdirSync, writeFileSync } from "fs"
import path from "path"
import { PrismaClient } from "../app/generated/prisma"
import {
  hasReopenConflict,
  reopenConcludedBooking,
} from "../app/_lib/booking-reopen"
import { formatInBarbershopTz } from "../app/_lib/timezone"

const args = process.argv.slice(2)
const apply = args.includes("--apply")
const ids = [...new Set(args.filter((arg) => !arg.startsWith("--")))]

const ROOT = path.resolve(__dirname, "..")
const db = new PrismaClient()

const phoneTail = (phone: string | null) => {
  const digits = (phone ?? "").replace(/\D/g, "")
  return digits.length >= 4 ? `••••-${digits.slice(-4)}` : "—"
}

const backup = async () => {
  // SQL cru: todas as colunas que existem no banco.
  const rows = await db.$queryRaw<
    unknown[]
  >`SELECT * FROM "Booking" WHERE id = ANY(${ids}::text[]) ORDER BY "date"`
  const dir = path.join(ROOT, "backups")
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  const file = path.join(
    dir,
    `pre-reopen-concluded-${new Date().toISOString().replace(/[:.]/g, "-")}.json`,
  )
  writeFileSync(file, JSON.stringify(rows, null, 2))
  return { file, count: rows.length }
}

const main = async () => {
  if (ids.length === 0) {
    console.error(
      "Informe o id de cada agendamento a reabrir. Ex.: scripts/reopen-concluded-bookings.ts <id> [--apply]",
    )
    process.exitCode = 1
    return
  }

  console.log(
    apply ? "Modo: --apply (grava)\n" : "Modo: dry-run (nada é gravado)\n",
  )

  const { file, count } = await backup()
  console.log(`Backup de ${count} linha(s): ${path.relative(ROOT, file)}\n`)

  const now = new Date()
  let toReopen = 0
  let reopened = 0
  let refused = 0

  for (const id of ids) {
    const booking = await db.booking.findUnique({
      where: { id },
      select: {
        id: true,
        barberId: true,
        date: true,
        durationMinutes: true,
        status: true,
        guestName: true,
        guestPhone: true,
        updatedAt: true,
        user: { select: { name: true } },
        barber: { select: { name: true } },
        services: { select: { service: { select: { name: true } } } },
      },
    })

    if (!booking) {
      console.log(`✗ ${id}: não encontrado.`)
      refused++
      continue
    }

    console.log(`• ${booking.id}`)
    console.log(
      `  ${booking.user?.name ?? booking.guestName ?? "—"} · ${phoneTail(booking.guestPhone)} · ${booking.barber.name}`,
    )
    console.log(
      `  ${formatInBarbershopTz(booking.date, "dd/MM/yyyy HH:mm")} (${booking.durationMinutes} min) · ${booking.services.map((s) => s.service.name).join(", ")}`,
    )
    console.log(
      `  status ${booking.status} · atualizado em ${formatInBarbershopTz(booking.updatedAt, "dd/MM/yyyy HH:mm:ss")}`,
    )

    if (booking.status !== "CONCLUIDO") {
      console.log("  ✗ não é CONCLUIDO: fica como está.\n")
      refused++
      continue
    }
    if (booking.date.getTime() <= now.getTime()) {
      console.log(
        '  ✗ o horário já passou: fica como está (use "Reabrir" no admin, se for o caso).\n',
      )
      refused++
      continue
    }
    if (await hasReopenConflict(db, booking)) {
      console.log(
        "  ✗ outro agendamento ativo ocupa o horário: fica como está.\n",
      )
      refused++
      continue
    }

    if (!apply) {
      console.log("  → seria reaberto: CONCLUIDO → CONFIRMADO\n")
      toReopen++
      continue
    }

    const result = await reopenConcludedBooking(db, booking.id)
    if (result.ok) {
      console.log("  ✓ reaberto: CONCLUIDO → CONFIRMADO\n")
      reopened++
    } else {
      console.log(`  ✗ não reaberto: ${result.message}\n`)
      refused++
    }
  }

  console.log(
    apply
      ? `Reabertos: ${reopened}. Não reabertos: ${refused}.`
      : `Seriam reabertos: ${toReopen}. Não seriam: ${refused}. Para gravar, rode de novo com --apply.`,
  )
}

main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(() => db.$disconnect())
