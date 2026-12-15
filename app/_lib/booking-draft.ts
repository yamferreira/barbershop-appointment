import { isDayKey } from "./timezone"

/**
 * Escolha em andamento (serviços, dia e horário) guardada durante o login com
 * o Google, para o visitante voltar ao fluxo de agendar sem refazer tudo.
 *
 * - `sessionStorage`: fica só nesta aba e some ao fechá-la; sobrevive ao vai e
 *   volta do login, que acontece na mesma aba.
 * - Nada pessoal: sem nome nem telefone, só ids e horário.
 * - É lido uma vez (`takeBookingDraft` apaga) e vale por
 *   `BOOKING_DRAFT_MAX_AGE_MS`. Fora do formato, vencido ou com o
 *   armazenamento bloqueado, é ignorado sem erro: o fluxo só começa do zero.
 * - É só a tela: o horário volta como sugestão, a oferta do dia confere se
 *   ainda está livre e o servidor decide no Confirmar.
 */

const STORAGE_KEY = "nobre:rascunho-agendamento"

/** Tempo para ir ao Google e voltar. Depois disso, a escolha é descartada. */
export const BOOKING_DRAFT_MAX_AGE_MS = 30 * 60_000

const MAX_SERVICES = 20
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/

export interface BookingDraft {
  serviceIds: string[]
  /** "yyyy-MM-dd" do dia escolhido, se houver. */
  dayKey?: string
  /** Horário escolhido, se houver (só com `dayKey`). */
  slot?: { barberId: string; time: string }
}

interface StoredDraft extends BookingDraft {
  savedAt: number
}

const isShortString = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= 100

/** Confere o formato do que veio do armazenamento. */
export const parseBookingDraft = (
  raw: unknown,
  now = Date.now(),
): BookingDraft | null => {
  if (!raw || typeof raw !== "object") return null
  const value = raw as Record<string, unknown>

  const savedAt = value.savedAt
  if (
    typeof savedAt !== "number" ||
    savedAt > now ||
    now - savedAt > BOOKING_DRAFT_MAX_AGE_MS
  ) {
    return null
  }

  const ids = value.serviceIds
  if (
    !Array.isArray(ids) ||
    ids.length === 0 ||
    ids.length > MAX_SERVICES ||
    !ids.every(isShortString)
  ) {
    return null
  }
  const draft: BookingDraft = { serviceIds: [...new Set(ids)] }

  if (isDayKey(value.dayKey)) {
    draft.dayKey = value.dayKey
    const slot = value.slot as Record<string, unknown> | undefined
    if (
      slot &&
      typeof slot === "object" &&
      isShortString(slot.barberId) &&
      typeof slot.time === "string" &&
      TIME_PATTERN.test(slot.time)
    ) {
      draft.slot = { barberId: slot.barberId, time: slot.time }
    }
  }
  return draft
}

export const saveBookingDraft = (draft: BookingDraft) => {
  if (draft.serviceIds.length === 0) return
  try {
    const stored: StoredDraft = { ...draft, savedAt: Date.now() }
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(stored))
  } catch {
    // Bloqueado ou cheio: depois do login o fluxo só começa do zero.
  }
}

/** Lê e apaga: o rascunho vale para uma volta só. */
export const takeBookingDraft = (): BookingDraft | null => {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    window.sessionStorage.removeItem(STORAGE_KEY)
    return parseBookingDraft(JSON.parse(raw))
  } catch {
    return null
  }
}
