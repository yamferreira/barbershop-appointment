/**
 * Teste de regressão do controle de acesso: requisita, SEM login, cada rota
 * protegida e falha se o corpo da resposta (inclusive o de um redirect 307)
 * trouxer dado sensível.
 *
 *   npx ts-node -O '{"module":"commonjs"}' scripts/check-admin-leak.ts http://localhost:3000
 *   npx ts-node -O '{"module":"commonjs"}' scripts/check-admin-leak.ts https://nobrebarbearia.vercel.app
 *
 * Sem URL, usa http://localhost:3000. Sai com código 1 se achar dado sensível.
 *
 * O que procura:
 * - sempre: telefone formatado, link wa.me/tel:, link do feed (.ics, webcal://),
 *   qualquer sequência de 64 caracteres hex (formato do `calendarToken`) e os
 *   títulos das telas do admin que só aparecem com a página renderizada;
 * - com acesso ao banco (DATABASE_URL do .env), também os valores reais: todo
 *   `calendarToken`, todo telefone e nome de cliente dos agendamentos e todo
 *   nome e e-mail de usuário, os motivos de bloqueio de dia e os nomes de
 *   bloqueio de horário. O banco é só LIDO (SELECT), e nenhum valor é
 *   impresso: o relatório diz só a categoria e quantas ocorrências.
 *
 * Link privado do agendamento: pede /agendamento/<token aleatório> (e o .ics
 * dele) com um token no formato certo que não existe, e um malformado. Tem de
 * ser 404 e sem dado sensível. Com o banco, os `accessToken` reais também
 * entram na busca: nenhuma resposta anônima pode trazer um.
 *
 * Push: a tela /admin/notificacoes entra nas rotas protegidas e, com o
 * banco, endpoint e chaves de toda assinatura (`PushSubscription`) entram na
 * busca. O service worker (/sw.js), o manifest do painel e os ícones dele são
 * públicos de propósito: têm de responder 200 e sem dado nenhum.
 *
 * `--sem-banco` pula a parte do banco e fica só com os padrões genéricos.
 *
 * Cada rota é pedida como HTML e como payload RSC (o que a navegação no client
 * busca), três vezes cada: o tempo de resposta varia entre tentativas, e uma
 * só poderia passar por sorte. A exceção são os arquivos públicos do painel
 * (/sw.js e o manifest): arquivos estáticos, que o navegador pede sem o
 * cabeçalho RSC. São pedidos só assim, também três vezes; com o cabeçalho RSC
 * a Vercel responde 404, um pedido que nenhum navegador faz.
 */
import { randomBytes } from "crypto"
import { PrismaClient } from "../app/generated/prisma"

const args = process.argv.slice(2)
const useDb = !args.includes("--sem-banco")
const baseUrl = (
  args.find((arg) => !arg.startsWith("--")) ?? "http://localhost:3000"
).replace(/\/+$/, "")

const ATTEMPTS = 3

/** Rotas que exigem login (BARBEIRO no /admin, qualquer usuário em /bookings). */
const PROTECTED_ROUTES = [
  "/admin",
  "/admin/agendamentos",
  "/admin/calendario",
  "/admin/bloqueios",
  "/admin/horarios",
  "/admin/servicos",
  "/admin/notificacoes",
  "/bookings",
]

/**
 * Link privado com token que não existe (formato certo, 32 bytes aleatórios
 * como os de verdade) e com token malformado: o mesmo 404, sem dado.
 */
const randomToken = randomBytes(32).toString("base64url")
const PRIVATE_LINK_ROUTES = [
  `/agendamento/${randomToken}`,
  "/agendamento/token-malformado",
  `/api/agendamento/${randomToken}.ics`,
  "/api/agendamento/token-malformado.ics",
]

/**
 * Arquivos do app do painel (PWA), públicos de propósito: o navegador os
 * busca sem login. Têm de responder 200 e não trazer dado nenhum. Pedidos só
 * como o navegador pede (`BROWSER_VARIANT`), não como HTML/RSC.
 */
const PUBLIC_ASSET_ROUTES = ["/sw.js", "/admin.webmanifest"]

/** Os `<h1>` das telas do admin. */
const ADMIN_TITLES = [
  "Agendamentos de hoje",
  "Agendamentos",
  "Bloquear dias",
  "Bloqueios",
  "Calendário",
  "Horário de funcionamento",
  "Notificações",
  "Serviços",
]

interface Detector {
  label: string
  /** Quantas vezes aparece no corpo. */
  count: (body: string) => number
}

const regexDetector = (label: string, pattern: RegExp): Detector => ({
  label,
  count: (body) => body.match(new RegExp(pattern.source, "g"))?.length ?? 0,
})

const GENERIC_DETECTORS: Detector[] = [
  regexDetector("telefone formatado", /\(\d{2}\) \d{4,5}-\d{4}/),
  regexDetector("link do WhatsApp", /wa\.me\/\d/),
  regexDetector("link tel:", /tel:\+?\d/),
  regexDetector("link do feed .ics", /\/api\/calendar\//),
  regexDetector("link webcal://", /webcal:\/\//),
  regexDetector(
    "sequência de 64 hex (calendarToken)",
    /(?<![0-9a-f])[0-9a-f]{64}(?![0-9a-f])/,
  ),
  regexDetector("aviso da tela de calendário", /Não compartilhe estes links/),
  // Título (h1) de cada tela do admin, no HTML ou no payload RSC. Pega a
  // página renderizada mesmo quando ela não tem dado nenhum.
  regexDetector(
    "título de tela do admin",
    new RegExp(
      `(?:<h1 class="text-xl font-bold">|"text-xl font-bold","children":")` +
        `(?:${ADMIN_TITLES.join("|")})(?:<|")`,
    ),
  ),
]

const literalDetector = (label: string, values: string[]): Detector => {
  const unique = [...new Set(values)]
  return {
    label,
    count: (body) =>
      unique.reduce((total, value) => total + body.split(value).length - 1, 0),
  }
}

const SAO_PAULO_DAY = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Sao_Paulo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
})

/**
 * Valores reais do banco, só para comparar. Nada daqui é impresso. Também
 * devolve alguns dias com agendamento, para pedir /admin/agendamentos?data=
 * num dia que de fato tem o que vazar.
 */
const loadDbDetectors = async () => {
  const db = new PrismaClient()
  try {
    const [
      barbers,
      bookings,
      users,
      blocks,
      timeBlocks,
      accessTokens,
      pushSubscriptions,
    ] = await Promise.all([
      db.barber.findMany({ select: { calendarToken: true } }),
      db.booking.findMany({
        select: { guestName: true, guestPhone: true, date: true },
      }),
      db.user.findMany({ select: { name: true, email: true } }),
      // O motivo é texto livre do barbeiro ("Médico"...); feriado não é segredo.
      db.blockedDate.findMany({
        where: { NOT: { reason: { startsWith: "Feriado" } } },
        select: { reason: true },
      }),
      // Nome do bloqueio de horário, texto livre do barbeiro. Antes da
      // migração `time_block` a tabela não existe: segue sem esses nomes.
      db.timeBlock.findMany({ select: { name: true } }).catch((error) => {
        if (error?.code === "P2021") return []
        throw error
      }),
      // Link privado do agendamento. Antes da migração `booking_access_token`
      // a coluna não existe: segue sem esses tokens.
      db.booking
        .findMany({
          where: { accessToken: { not: null } },
          select: { accessToken: true },
        })
        .then((rows) => rows.flatMap((row) => row.accessToken ?? []))
        .catch((error) => {
          if (error?.code === "P2022") return [] as string[]
          throw error
        }),
      // Assinaturas push do barbeiro (credenciais do aparelho). Antes da
      // migração `push_subscription` a tabela não existe: segue sem elas.
      db.pushSubscription
        .findMany({ select: { endpoint: true, p256dh: true, auth: true } })
        .catch((error) => {
          if (error?.code === "P2021") return []
          throw error
        }),
    ])
    const reasons = blocks
      .map((block) => block.reason?.trim() ?? "")
      .filter((reason) => reason.length >= 4)
    const timeBlockNames = timeBlocks
      .map((block) => block.name.trim())
      .filter((name) => name.length >= 4)

    const phones = bookings
      .map((booking) => booking.guestPhone?.replace(/\D/g, "") ?? "")
      .filter((digits) => digits.length >= 10)
    const guestNames = bookings
      .map((booking) => booking.guestName?.trim() ?? "")
      .filter((name) => name.length >= 4)
    const userNames = users
      .map((user) => user.name?.trim() ?? "")
      .filter((name) => name.length >= 4)
    const emails = users
      .map((user) => user.email?.trim() ?? "")
      .filter((email) => email.includes("@"))

    const now = new Date()
    const upcomingDays = [
      ...new Set(
        bookings
          .filter((booking) => booking.date >= now)
          .sort((a, b) => a.date.getTime() - b.date.getTime())
          .map((booking) => SAO_PAULO_DAY.format(booking.date)),
      ),
    ].slice(0, 3)

    const detectors = [
      literalDetector(
        "calendarToken real",
        barbers.map((b) => b.calendarToken),
      ),
      literalDetector("telefone de cliente (dígitos)", phones),
      literalDetector("nome de cliente (agendamento)", guestNames),
      literalDetector("nome de usuário", userNames),
      literalDetector("e-mail de usuário", emails),
      literalDetector("motivo de bloqueio", reasons),
      literalDetector("nome de bloqueio de horário", timeBlockNames),
      literalDetector("token de link de agendamento", accessTokens),
      literalDetector(
        "endpoint de push",
        pushSubscriptions.map((sub) => sub.endpoint),
      ),
      literalDetector(
        "chave de push",
        pushSubscriptions.flatMap((sub) => [sub.p256dh, sub.auth]),
      ),
    ]

    console.log(
      `Banco (só leitura): ${barbers.length} token(s), ${new Set(phones).size} telefone(s), ` +
        `${new Set(guestNames).size} nome(s) de cliente, ${new Set(userNames).size} nome(s) e ` +
        `${new Set(emails).size} e-mail(s) de usuário, ${new Set(reasons).size} motivo(s) de ` +
        `bloqueio, ${new Set(timeBlockNames).size} nome(s) de bloqueio de horário e ` +
        `${accessTokens.length} token(s) de link de agendamento e ` +
        `${pushSubscriptions.length} assinatura(s) push para procurar.`,
    )
    return { detectors, upcomingDays }
  } finally {
    await db.$disconnect()
  }
}

interface Variant {
  name: "HTML" | "RSC" | "navegador"
  headers: Record<string, string>
}

/** Páginas e rotas dinâmicas: como documento HTML e como payload RSC. */
const PAGE_VARIANTS: readonly Variant[] = [
  { name: "HTML", headers: { Accept: "text/html" } },
  { name: "RSC", headers: { RSC: "1", Accept: "text/x-component" } },
]

/**
 * Arquivo estático pedido como o navegador pede o service worker e o
 * manifest: sem o cabeçalho RSC, aceitando qualquer tipo.
 */
const BROWSER_VARIANT: Variant = {
  name: "navegador",
  headers: { Accept: "*/*" },
}

const main = async () => {
  console.log(`Alvo: ${baseUrl} (sem login)`)

  let detectors = GENERIC_DETECTORS
  const routes = [...PROTECTED_ROUTES]
  if (useDb) {
    const loaded = await loadDbDetectors()
    detectors = [...GENERIC_DETECTORS, ...loaded.detectors]
    routes.push(
      ...loaded.upcomingDays.map((day) => `/admin/agendamentos?data=${day}`),
    )
  } else {
    console.log("Sem banco: só os padrões genéricos.")
  }
  console.log("")

  let leaks = 0

  const checks = [
    ...routes.map((route) => ({
      route,
      expect: "redirect" as const,
      variants: PAGE_VARIANTS,
    })),
    ...PRIVATE_LINK_ROUTES.map((route) => ({
      route,
      expect: "notFound" as const,
      variants: PAGE_VARIANTS,
    })),
    ...PUBLIC_ASSET_ROUTES.map((route) => ({
      route,
      expect: "ok" as const,
      variants: [BROWSER_VARIANT],
    })),
  ]

  for (const { route, expect, variants } of checks) {
    for (const variant of variants) {
      const found = new Map<string, number>()
      const statuses = new Set<number>()
      let unexpected = 0

      for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
        const response = await fetch(`${baseUrl}${route}`, {
          headers: { ...variant.headers, "User-Agent": "admin-leak-check" },
          redirect: "manual",
          cache: "no-store",
        })
        statuses.add(response.status)
        // No HTML, o payload RSC vem dentro de strings JS, com as aspas
        // escapadas (\"). Desfeito o escape, HTML e RSC se procuram igual.
        const body = (await response.text()).replace(/\\"/g, '"')
        // Sem login, toda rota daqui tem de redirecionar. No HTML isso é um
        // 3xx; no payload RSC o Next responde 200 e manda o redirect dentro
        // do corpo (`NEXT_REDIRECT;...`). Fora disso, a página abriu para
        // qualquer um.
        const isRedirect =
          (response.status >= 300 && response.status < 400) ||
          (variant.name === "RSC" && body.includes("NEXT_REDIRECT;"))
        // Link privado inexistente ou malformado: tem de ser 404. Como no
        // redirect, o payload RSC vem com 200 e o 404 dentro do corpo
        // (`NEXT_HTTP_ERROR_FALLBACK;404`), que é a página "não encontrada".
        const isNotFound =
          response.status === 404 ||
          (variant.name === "RSC" &&
            response.status === 200 &&
            body.includes("NEXT_HTTP_ERROR_FALLBACK;404"))
        const isExpected =
          expect === "redirect"
            ? isRedirect
            : expect === "notFound"
              ? isNotFound
              : response.status === 200
        if (!isExpected) unexpected++
        for (const detector of detectors) {
          const count = detector.count(body)
          if (count > 0) {
            found.set(
              detector.label,
              Math.max(found.get(detector.label) ?? 0, count),
            )
          }
        }
      }

      const statusText = [...statuses].join("/")
      const label = `${route} [${variant.name}]`.padEnd(48)

      if (found.size === 0 && unexpected === 0) {
        console.log(`  OK      ${label} status ${statusText}`)
        continue
      }

      leaks++
      const details = [...found].map(([what, count]) => `${what} ×${count}`)
      if (unexpected > 0) {
        details.push(
          expect === "redirect"
            ? `sem redirecionar em ${unexpected} de ${ATTEMPTS}`
            : expect === "notFound"
              ? `sem 404 em ${unexpected} de ${ATTEMPTS}`
              : `sem 200 em ${unexpected} de ${ATTEMPTS}`,
        )
      }
      console.log(
        `  VAZOU   ${label} status ${statusText}: ${details.join("; ")}`,
      )
    }
  }

  console.log("")
  if (leaks > 0) {
    console.log(
      `FALHOU: ${leaks} resposta(s) com dado sensível ou com o status errado.`,
    )
    process.exit(1)
  }
  console.log("PASSOU: nenhuma resposta anônima trouxe dado sensível.")
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
