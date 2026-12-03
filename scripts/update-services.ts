/**
 * Atualiza o catálogo de serviços para `SERVICE_CATALOG` (prisma/service-catalog.ts).
 *
 *   npx ts-node -O '{"module":"commonjs"}' scripts/update-services.ts          # dry-run
 *   npx ts-node -O '{"module":"commonjs"}' scripts/update-services.ts --apply  # grava
 *
 * Sem `--apply` nada é gravado: só imprime a tabela "antes → depois".
 *
 * Em qualquer modo, antes de tudo, exporta as linhas atuais de
 * BarbershopService para backups/pre-update-services-<data>.json (pasta fora
 * do git).
 *
 * Idempotente: casa os serviços por nome (sem acento e sem caixa, aceitando os
 * nomes antigos em `aliases`), então rodar de novo não cria duplicatas nem
 * muda nada que já está certo. Nunca apaga serviço: Massagem e Pézinho ficam
 * com active = false, porque agendamentos antigos apontam para eles.
 */
import { existsSync, mkdirSync, writeFileSync } from "fs"
import path from "path"
import { PrismaClient } from "../app/generated/prisma"
import {
  type CatalogService,
  DEACTIVATED_SERVICES,
  normalizeServiceName,
  SERVICE_CATALOG,
} from "../prisma/service-catalog"

const apply = process.argv.includes("--apply")
const db = new PrismaClient()

interface CurrentService {
  id: string
  name: string
  price: number
  durationMinutes: number
  includedInOthers: boolean
  position: number
  active: boolean
  imageUrl: string | null
}

type Fields = Omit<CurrentService, "id">

type Plan =
  | { kind: "update"; current: CurrentService; next: Fields }
  | { kind: "create"; next: Fields; description: string }
  | { kind: "untouched"; current: CurrentService }

const ROOT = path.resolve(__dirname, "..")

const backup = async () => {
  // SQL cru: exporta todas as colunas que existem no banco, inclusive as que
  // o schema deste código ainda não conheça.
  const rows = await db.$queryRaw<
    unknown[]
  >`SELECT * FROM "BarbershopService" ORDER BY "position", "createdAt"`
  const dir = path.join(ROOT, "backups")
  mkdirSync(dir, { recursive: true })
  const file = path.join(
    dir,
    `pre-update-services-${new Date().toISOString().replace(/[:.]/g, "-")}.json`,
  )
  writeFileSync(file, JSON.stringify(rows, null, 2))
  return { file, count: rows.length }
}

const findMatches = (current: CurrentService[], names: string[]) => {
  const wanted = new Set(names.map(normalizeServiceName))
  return current.filter((service) =>
    wanted.has(normalizeServiceName(service.name)),
  )
}

const buildPlan = (current: CurrentService[]): Plan[] => {
  const plan: Plan[] = []
  const handled = new Set<string>()

  SERVICE_CATALOG.forEach((entry: CatalogService, index) => {
    const matches = findMatches(current, [entry.name, ...(entry.aliases ?? [])])
    if (matches.length > 1) {
      throw new Error(
        `Mais de um serviço no banco corresponde a "${entry.name}": ${matches
          .map((m) => `"${m.name}"`)
          .join(", ")}. Resolva à mão antes de rodar.`,
      )
    }
    if (
      entry.imageUrl &&
      !existsSync(path.join(ROOT, "public", entry.imageUrl))
    ) {
      const message = `Foto de "${entry.name}" não existe: public${entry.imageUrl}`
      // No dry-run só avisa; gravar apontando para um arquivo que não existe
      // deixaria o card quebrado.
      if (apply) throw new Error(message)
      console.warn(`AVISO: ${message}`)
    }

    const [match] = matches
    const next: Fields = {
      name: entry.name,
      price: entry.price,
      durationMinutes: entry.durationMinutes,
      includedInOthers: entry.includedInOthers,
      position: index + 1,
      active: true,
      imageUrl: entry.imageUrl ?? match?.imageUrl ?? null,
    }
    if (match) {
      handled.add(match.id)
      plan.push({ kind: "update", current: match, next })
    } else {
      plan.push({ kind: "create", next, description: entry.description })
    }
  })

  // Desativados vão para o fim, na ordem em que estavam.
  let position = SERVICE_CATALOG.length
  const deactivated = findMatches(current, DEACTIVATED_SERVICES).sort(
    (a, b) => a.position - b.position,
  )
  for (const service of deactivated) {
    handled.add(service.id)
    position += 1
    plan.push({
      kind: "update",
      current: service,
      next: { ...service, position, active: false },
    })
  }

  // Fora do catálogo e da lista de desativação: não mexe, só avisa.
  for (const service of current) {
    if (!handled.has(service.id))
      plan.push({ kind: "untouched", current: service })
  }
  return plan
}

const money = (value: number) => `R$ ${value.toFixed(2).replace(".", ",")}`
const show: Record<keyof Fields, (value: never) => string> = {
  name: (v: string) => v,
  price: (v: number) => money(v),
  durationMinutes: (v: number) => `${v} min`,
  includedInOthers: (v: boolean) => (v ? "não soma" : "soma"),
  position: (v: number) => String(v),
  active: (v: boolean) => (v ? "ativo" : "inativo"),
  imageUrl: (v: string | null) => v ?? "(sem foto)",
}
const label: Record<keyof Fields, string> = {
  name: "nome",
  price: "preço",
  durationMinutes: "duração",
  includedInOthers: "tempo",
  position: "posição",
  active: "status",
  imageUrl: "foto",
}

const printPlan = (plan: Plan[]) => {
  let changes = 0
  for (const item of plan) {
    if (item.kind === "untouched") {
      console.log(
        `\n• ${item.current.name}: FORA DO CATÁLOGO, não será alterado`,
      )
      continue
    }
    if (item.kind === "create") {
      changes += 1
      console.log(`\n+ ${item.next.name}: CRIAR`)
      for (const key of Object.keys(label) as (keyof Fields)[]) {
        console.log(
          `    ${label[key].padEnd(8)} ${show[key](item.next[key] as never)}`,
        )
      }
      continue
    }
    const diffs = (Object.keys(label) as (keyof Fields)[]).filter(
      (key) => item.current[key] !== item.next[key],
    )
    console.log(
      `\n${diffs.length ? "~" : "="} ${item.current.name}${diffs.length ? "" : ": sem mudança"}`,
    )
    changes += diffs.length ? 1 : 0
    for (const key of diffs) {
      console.log(
        `    ${label[key].padEnd(8)} ${show[key](item.current[key] as never)} → ${show[key](item.next[key] as never)}`,
      )
    }
  }
  return changes
}

const main = async () => {
  const { file, count } = await backup()
  console.log(`Backup de ${count} serviços: ${path.relative(ROOT, file)}`)

  const barbershop = await db.barbershop.findFirst({ select: { id: true } })
  if (!barbershop) throw new Error("Nenhuma barbearia cadastrada.")

  const rows = await db.barbershopService.findMany({
    where: { barbershopId: barbershop.id },
    orderBy: [{ position: "asc" }, { createdAt: "asc" }],
  })
  const current: CurrentService[] = rows.map((row) => ({
    id: row.id,
    name: row.name,
    price: Number(row.price),
    durationMinutes: row.durationMinutes,
    includedInOthers: row.includedInOthers,
    position: row.position,
    active: row.active,
    imageUrl: row.imageUrl,
  }))

  const plan = buildPlan(current)
  console.log(
    apply ? "\n=== APLICANDO ===" : "\n=== DRY-RUN (nada será gravado) ===",
  )
  const changes = printPlan(plan)
  console.log(`\n${changes} serviço(s) com mudança.`)

  if (!apply) {
    console.log("Para gravar, rode de novo com --apply.")
    return
  }
  if (changes === 0) return

  await db.$transaction(async (tx) => {
    // A mesma trava que o admin usa ao reordenar ou criar serviços.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(3, hashtext(${barbershop.id}))`
    for (const item of plan) {
      if (item.kind === "update") {
        await tx.barbershopService.update({
          where: { id: item.current.id },
          data: item.next,
        })
      } else if (item.kind === "create") {
        await tx.barbershopService.create({
          data: {
            ...item.next,
            description: item.description,
            barbershopId: barbershop.id,
          },
        })
      }
    }
  })
  console.log("Catálogo atualizado.")
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
  .finally(() => db.$disconnect())
