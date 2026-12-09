import { isBookingAccessToken, MAX_GUEST_TOKENS } from "./booking-link"

/**
 * Tokens dos agendamentos feitos NESTE aparelho, no `localStorage`, para a
 * home mostrar "Seus agendamentos" a quem agenda sem conta.
 *
 * Todo acesso fica em try/catch: o armazenamento pode estar bloqueado (aba
 * anônima do Safari antigo, cookies desligados, cota cheia). Sem ele o site
 * continua funcionando; só o card do aparelho não aparece.
 *
 * Guarda no máximo `MAX_GUEST_TOKENS`, os mais recentes primeiro. Nada além
 * dos tokens: nome, telefone e horário vêm do servidor a cada visita.
 */

const STORAGE_KEY = "nobre:agendamentos"

/** Evento da janela avisando que a lista mudou (nesta aba). */
export const GUEST_BOOKINGS_CHANGED = "nobre:agendamentos-mudou"

const notify = () => {
  try {
    window.dispatchEvent(new Event(GUEST_BOOKINGS_CHANGED))
  } catch {
    // Sem janela (servidor): nada a avisar.
  }
}

export const readGuestTokens = (): string[] => {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return [...new Set(parsed.filter(isBookingAccessToken))].slice(
      0,
      MAX_GUEST_TOKENS,
    )
  } catch {
    return []
  }
}

const writeGuestTokens = (tokens: string[]) => {
  try {
    if (tokens.length === 0) window.localStorage.removeItem(STORAGE_KEY)
    else
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify(tokens.slice(0, MAX_GUEST_TOKENS)),
      )
  } catch {
    // Bloqueado ou cheio: o aparelho só não lembra.
  }
  notify()
}

/** Lembra um agendamento novo; o mais antigo sai quando passa do limite. */
export const rememberGuestToken = (token: string) => {
  if (!isBookingAccessToken(token)) return
  writeGuestTokens([token, ...readGuestTokens().filter((t) => t !== token)])
}

/** Esquece os tokens dados (cancelados, vinculados à conta...). */
export const forgetGuestTokens = (tokens: readonly string[]) => {
  if (tokens.length === 0) return
  const drop = new Set(tokens)
  const current = readGuestTokens()
  const next = current.filter((token) => !drop.has(token))
  if (next.length !== current.length) writeGuestTokens(next)
}

/** Fica só com os tokens dados, na ordem em que estavam. */
export const keepOnlyGuestTokens = (tokens: readonly string[]) => {
  const keep = new Set(tokens)
  const current = readGuestTokens()
  const next = current.filter((token) => keep.has(token))
  if (next.length !== current.length) writeGuestTokens(next)
}
