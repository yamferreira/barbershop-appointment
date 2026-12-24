/**
 * Endereço que o toque no aviso push abre, conferido de novo na página (o
 * service worker, public/sw.js, faz a mesma conferência antes de mandar).
 *
 * Só páginas do painel neste mesmo site; dos parâmetros, só `data` (dia
 * AAAA-MM-DD) e `destaque` (id de agendamento), cada um no seu formato. Todo
 * o resto cai fora. Qualquer outra coisa vira /admin.
 *
 * As regras são as mesmas do sw.js, linha por linha: o teste roda os dois com
 * a mesma tabela de casos.
 */

export const ADMIN_OPEN_URL = "/admin"

/** Mensagem do service worker para a janela do painel já aberta. */
export const PUSH_OPEN_MESSAGE = "nobre:abrir-aviso"

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/
const ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const ALLOWED_PARAMS: Record<string, RegExp> = {
  data: DAY_PATTERN,
  destaque: ID_PATTERN,
}

export const sanitizeAdminPushUrl = (value: unknown, origin: string) => {
  if (typeof value !== "string") return ADMIN_OPEN_URL
  try {
    const url = new URL(value, origin)
    if (url.origin !== origin) return ADMIN_OPEN_URL
    if (
      url.pathname !== ADMIN_OPEN_URL &&
      !url.pathname.startsWith(`${ADMIN_OPEN_URL}/`)
    ) {
      return ADMIN_OPEN_URL
    }
    const params = new URLSearchParams()
    for (const [name, pattern] of Object.entries(ALLOWED_PARAMS)) {
      const param = url.searchParams.get(name)
      if (param !== null && pattern.test(param)) params.set(name, param)
    }
    const query = params.toString()
    return `${url.pathname}${query ? `?${query}` : ""}`
  } catch {
    return ADMIN_OPEN_URL
  }
}
