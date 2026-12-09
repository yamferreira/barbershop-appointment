"use client"

import { MapPinIcon } from "lucide-react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useState } from "react"
import { toast } from "sonner"
import { claimGuestBookings } from "../../_actions/claim-guest-bookings"
import {
  formatBookingDay,
  formatBookingEnd,
  formatPrice,
} from "../../_lib/booking-display"
import { forgetGuestTokens } from "../../_lib/guest-bookings-storage"
import { formatDuration } from "../../_lib/schedule"
import { formatInBarbershopTz } from "../../_lib/timezone"
import { cn } from "../../_lib/utils"
import BookingShareActions from "./booking-share-actions"
import { Button } from "./button"
import { Card, CardContent } from "./card"
import CancelByTokenDialog, {
  type CancelByToken,
} from "./cancel-by-token-dialog"
import GoogleLinkPrompt from "./google-link-prompt"

/** O que a página do link mostra. Sem id, sem telefone completo. */
export interface BookingLinkViewData {
  status: "CONFIRMADO" | "CONCLUIDO" | "CANCELADO"
  date: Date
  durationMinutes: number
  serviceNames: string
  totalPrice: number
  clientName: string | null
  phoneTail: string | null
  /** Só com mais de um barbeiro ativo. */
  barberName?: string
  barbershopName: string
  address: string
  whatsAppNumber: string | null
  canCancel: boolean
  ownership: "none" | "mine" | "other"
  isLoggedIn: boolean
}

interface BookingLinkViewProps {
  token: string
  booking: BookingLinkViewData
  /** Trocam as actions (página temporária de testes visuais). */
  cancel?: CancelByToken
  claim?: typeof claimGuestBookings
}

const statusView = (booking: BookingLinkViewData, cancelled: boolean) => {
  if (cancelled || booking.status === "CANCELADO")
    return {
      label: "Cancelado",
      className: "border-red-300/40 bg-red-300/10 text-red-200",
    }
  if (booking.status === "CONCLUIDO")
    return {
      label: "Concluído",
      className: "border-emerald-300/40 bg-emerald-300/10 text-emerald-200",
    }
  if (!booking.canCancel)
    return {
      label: "Horário já passou",
      className:
        "border-[var(--brand-gold-line)] text-[var(--brand-cream-muted)]",
    }
  return {
    label: "Confirmado",
    className: "border-sky-300/40 bg-sky-300/10 text-sky-200",
  }
}

const Row = ({
  label,
  children,
  keepValue = false,
}: {
  label: string
  children: React.ReactNode
  /**
   * O valor fica inteiro numa linha e o rótulo é que quebra, se faltar
   * espaço (o preço numa tela de 320 px).
   */
  keepValue?: boolean
}) => (
  <div className="flex items-start justify-between gap-3">
    <p
      className={cn(
        "text-muted-foreground text-sm",
        keepValue ? "min-w-0" : "shrink-0",
      )}
    >
      {label}
    </p>
    <p
      className={cn(
        "text-right text-sm",
        keepValue ? "shrink-0 whitespace-nowrap" : "min-w-0 break-words",
      )}
    >
      {children}
    </p>
  </div>
)

const BookingLinkView = ({
  token,
  booking,
  cancel,
  claim = claimGuestBookings,
}: BookingLinkViewProps) => {
  const router = useRouter()
  // Mostra o cancelamento na hora; o `refresh` traz o status do servidor.
  const [cancelled, setCancelled] = useState(false)
  const [isClaiming, setIsClaiming] = useState(false)
  const [claimed, setClaimed] = useState(false)

  const isActive = booking.canCancel && !cancelled
  const status = statusView(booking, cancelled)
  const isMine = booking.ownership === "mine" || claimed

  const handleClaim = async () => {
    setIsClaiming(true)
    try {
      const result = await claim([token])
      if (result.success && result.linkedTokens.includes(token)) {
        forgetGuestTokens([token])
        setClaimed(true)
        toast.success("Agendamento vinculado à sua conta.")
        router.refresh()
      } else {
        toast.error(
          result.success
            ? "Este agendamento não pode mais ser vinculado."
            : result.message,
        )
      }
    } catch {
      toast.error("Não foi possível vincular agora. Tente de novo.")
    } finally {
      setIsClaiming(false)
    }
  }

  return (
    <Card>
      <CardContent className="space-y-5 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="font-display text-xl font-bold">Seu agendamento</h1>
          <span
            className={cn(
              "rounded-md border px-2 py-0.5 text-xs font-medium",
              status.className,
            )}
          >
            {status.label}
          </span>
        </div>

        <div className="space-y-3 rounded-lg border border-[var(--brand-gold-border)] p-4">
          {booking.clientName && (
            <Row label="Cliente">{booking.clientName}</Row>
          )}
          {booking.phoneTail && <Row label="Telefone">{booking.phoneTail}</Row>}
          <Row label="Serviços">{booking.serviceNames}</Row>
          <Row label="Data">{formatBookingDay(booking.date)}</Row>
          <Row label="Horário">
            {formatInBarbershopTz(booking.date, "HH:mm")} às{" "}
            {formatBookingEnd(booking.date, booking.durationMinutes)}
          </Row>
          <Row label="Duração">{formatDuration(booking.durationMinutes)}</Row>
          {booking.barberName && (
            <Row label="Barbeiro">{booking.barberName}</Row>
          )}
          <Row label="Valor pela tabela atual" keepValue>
            <span className="font-bold">{formatPrice(booking.totalPrice)}</span>
          </Row>
          {booking.address && (
            <div className="flex items-start gap-2 pt-1">
              <MapPinIcon
                className="mt-0.5 size-4 shrink-0 text-[var(--brand-gold)]"
                aria-hidden="true"
              />
              <p className="min-w-0 text-sm break-words">
                {booking.barbershopName} · {booking.address}
              </p>
            </div>
          )}
        </div>

        {isActive && (
          <>
            <BookingShareActions
              token={token}
              booking={{
                date: booking.date,
                durationMinutes: booking.durationMinutes,
                serviceNames: booking.serviceNames,
                barbershopName: booking.barbershopName,
                address: booking.address,
                clientName: booking.clientName,
              }}
              whatsAppNumber={booking.whatsAppNumber}
            />

            <CancelByTokenDialog
              token={token}
              cancel={cancel}
              triggerClassName="w-full"
              onCancelled={() => {
                setCancelled(true)
                router.refresh()
              }}
            />

            {!booking.isLoggedIn && <GoogleLinkPrompt token={token} />}

            {booking.isLoggedIn && booking.ownership === "none" && !claimed && (
              <div className="space-y-2 rounded-lg border border-[var(--brand-gold-border)] p-4">
                <p className="text-muted-foreground text-sm">
                  Guarde este agendamento na sua conta para vê-lo em qualquer
                  aparelho.
                </p>
                <Button
                  type="button"
                  variant="outline"
                  className="h-11 w-full"
                  onClick={handleClaim}
                  disabled={isClaiming}
                  aria-busy={isClaiming || undefined}
                >
                  {isClaiming ? "Vinculando…" : "Vincular à minha conta"}
                </Button>
              </div>
            )}
          </>
        )}

        {isMine && (
          <p className="text-muted-foreground text-sm">
            Este agendamento está na sua conta, em Agendamentos.
          </p>
        )}

        {!isActive && (
          <Button asChild className="h-11 w-full font-bold">
            <Link href="/">Fazer um novo agendamento</Link>
          </Button>
        )}
      </CardContent>
    </Card>
  )
}

export default BookingLinkView
