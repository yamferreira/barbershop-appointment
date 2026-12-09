"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import { useCallback, useEffect, useRef, useState } from "react"
import { claimGuestBookings } from "../../_actions/claim-guest-bookings"
import {
  getGuestBookings,
  type GuestBookingSummary,
} from "../../_actions/get-guest-bookings"
import { bookingLinkPath } from "../../_lib/booking-link"
import {
  forgetGuestTokens,
  GUEST_BOOKINGS_CHANGED,
  keepOnlyGuestTokens,
  readGuestTokens,
} from "../../_lib/guest-bookings-storage"
import BookingCard from "./booking-card"
import { Button } from "./button"
import CancelByTokenDialog, {
  type CancelByToken,
} from "./cancel-by-token-dialog"

interface GuestBookingsSectionProps {
  barbershopName?: string
  /** Com um só barbeiro ativo, o "com Fulano" fica de fora (como na conta). */
  showBarber: boolean
  /** Lido da sessão no servidor: decide se vincula antes de listar. */
  isLoggedIn: boolean
  /** Trocam as actions (página temporária de testes visuais). */
  load?: typeof getGuestBookings
  claim?: typeof claimGuestBookings
  cancel?: CancelByToken
}

type SectionState =
  | { phase: "idle" }
  | { phase: "loading"; placeholders: number }
  | { phase: "ready"; bookings: GuestBookingSummary[] }

/** Ações do card: "Ver detalhes" e "Cancelar", empilhados. */
const actionsClassName = "mt-1 flex w-full max-w-44 flex-col gap-2"

/**
 * O próprio card, com o texto transparente e as ações como blocos: a altura é
 * a do card real, então a lista entra no lugar sem empurrar a página.
 */
const BookingCardSkeleton = ({
  barbershopName,
  showBarber,
}: {
  barbershopName?: string
  showBarber: boolean
}) => (
  <div
    aria-hidden="true"
    className="pointer-events-none animate-pulse select-none [&_*]:!text-transparent"
  >
    <BookingCard
      serviceNames="Carregando"
      date={new Date()}
      durationMinutes={30}
      isConfirmed
      barbershopName={barbershopName}
      barberName={showBarber ? "Barbeiro" : undefined}
      actions={
        <div className={actionsClassName}>
          <div className="bg-muted/40 h-11 rounded-md" />
          <div className="bg-muted/40 h-11 rounded-md" />
        </div>
      }
    />
  </div>
)

/**
 * "Seus agendamentos" a partir dos links que o aparelho lembra.
 *
 * - Nada no HTML do servidor nem no primeiro render (o armazenamento só existe
 *   no navegador): sem diferença de hidratação.
 * - Sem token guardado, a seção não aparece nunca: não pisca para quem não
 *   agendou deste aparelho.
 * - Com token, um esqueleto da altura do card até a resposta, e a lista
 *   entra no lugar dele de uma vez.
 * - Com login, primeiro vincula à conta (os vinculados passam para o card
 *   "Agendamentos", que vem do servidor) e depois lista o resto.
 * - Os tokens que não voltam (cancelados, passados, inexistentes, já da
 *   conta) são esquecidos. Com erro de rede, nada é esquecido.
 */
const GuestBookingsSection = ({
  barbershopName,
  showBarber,
  isLoggedIn,
  load = getGuestBookings,
  claim = claimGuestBookings,
  cancel,
}: GuestBookingsSectionProps) => {
  const router = useRouter()
  const [state, setState] = useState<SectionState>({ phase: "idle" })
  // As escritas desta própria seção no armazenamento também disparam o
  // evento de mudança; sem isto, cada limpeza pediria a lista de novo.
  const ignoreChanges = useRef(false)
  const runId = useRef(0)

  const quietly = (write: () => void) => {
    ignoreChanges.current = true
    try {
      write()
    } finally {
      ignoreChanges.current = false
    }
  }

  const refresh = useCallback(async () => {
    const id = ++runId.current
    let tokens = readGuestTokens()
    if (tokens.length === 0) {
      setState({ phase: "ready", bookings: [] })
      return
    }
    // Já mostrando cards, a atualização acontece por trás, sem esqueleto.
    setState((current) =>
      current.phase === "ready" && current.bookings.length > 0
        ? current
        : { phase: "loading", placeholders: Math.min(tokens.length, 2) },
    )

    try {
      if (isLoggedIn) {
        const claimed = await claim(tokens)
        if (claimed.success && claimed.linkedTokens.length > 0) {
          quietly(() => forgetGuestTokens(claimed.linkedTokens))
          tokens = readGuestTokens()
          // O card da conta vem do servidor: atualiza para incluir os
          // vinculados agora.
          router.refresh()
        }
      }

      const bookings = tokens.length > 0 ? await load(tokens) : []
      if (id !== runId.current) return
      if (bookings === null) {
        setState({ phase: "ready", bookings: [] })
        return
      }
      quietly(() => keepOnlyGuestTokens(bookings.map((b) => b.token)))
      setState({ phase: "ready", bookings })
    } catch {
      // Sem rede ou erro no servidor: não esquece nada, só não mostra.
      if (id !== runId.current) return
      setState((current) =>
        current.phase === "ready" ? current : { phase: "ready", bookings: [] },
      )
    }
  }, [claim, isLoggedIn, load, router])

  useEffect(() => {
    void refresh()
    const onChange = () => {
      if (!ignoreChanges.current) void refresh()
    }
    window.addEventListener(GUEST_BOOKINGS_CHANGED, onChange)
    return () => window.removeEventListener(GUEST_BOOKINGS_CHANGED, onChange)
  }, [refresh])

  if (state.phase === "idle") return null
  if (state.phase === "ready" && state.bookings.length === 0) return null

  return (
    <div className="pb-6">
      <h2 className="mb-3 text-xs font-bold text-[var(--brand-gold)] uppercase">
        {isLoggedIn
          ? "Outros agendamentos deste aparelho"
          : "Seus agendamentos"}
      </h2>
      <div className="space-y-3" aria-busy={state.phase === "loading"}>
        {state.phase === "loading"
          ? Array.from({ length: state.placeholders }, (_, index) => (
              <BookingCardSkeleton
                key={index}
                barbershopName={barbershopName}
                showBarber={showBarber}
              />
            ))
          : state.bookings.map((booking) => (
              <BookingCard
                key={booking.token}
                serviceNames={booking.serviceNames}
                date={booking.date}
                durationMinutes={booking.durationMinutes}
                isConfirmed
                barbershopName={barbershopName}
                barberName={showBarber ? booking.barberName : undefined}
                actions={
                  <div className={actionsClassName}>
                    <Button asChild variant="outline" className="h-11 w-full">
                      <Link
                        href={bookingLinkPath(booking.token)}
                        prefetch={false}
                      >
                        Ver detalhes
                      </Link>
                    </Button>
                    <CancelByTokenDialog
                      token={booking.token}
                      cancel={cancel}
                      triggerLabel="Cancelar"
                      triggerClassName="w-full"
                    />
                  </div>
                }
              />
            ))}
      </div>
    </div>
  )
}

export default GuestBookingsSection
