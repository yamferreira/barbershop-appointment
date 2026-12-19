"use client"

import { CheckCircle2Icon, MapPinIcon } from "lucide-react"
import { useEffect, useRef } from "react"
import { useInAppBrowser } from "../../_hooks/use-in-app-browser"
import {
  formatBookingDay,
  formatBookingEnd,
  formatPrice,
} from "../../_lib/booking-display"
import { formatDuration } from "../../_lib/schedule"
import { formatInBarbershopTz } from "../../_lib/timezone"
import BookingShareActions from "./booking-share-actions"
import { Button } from "./button"
import { Card, CardContent } from "./card"
import GoogleLinkPrompt from "./google-link-prompt"

/** O que a tela de confirmação mostra, todo vindo do agendamento recém-criado. */
export interface ConfirmedBooking {
  token: string
  date: Date
  durationMinutes: number
  serviceNames: string
  totalPrice: number
  /** Só com mais de um barbeiro ativo. */
  barberName?: string
  clientName?: string
}

export interface ConfirmationBarbershop {
  name: string
  address: string
  whatsAppNumber: string | null
}

interface BookingConfirmationProps {
  booking: ConfirmedBooking
  barbershop: ConfirmationBarbershop
  isGuest: boolean
  onNewBooking: () => void
}

const SummaryRow = ({
  label,
  children,
}: {
  label: string
  children: React.ReactNode
}) => (
  <div className="flex items-start justify-between gap-3">
    <p className="text-muted-foreground shrink-0 text-sm">{label}</p>
    <p className="min-w-0 text-right text-sm break-words">{children}</p>
  </div>
)

/** Tela depois de agendar: resumo, link privado e atalhos. */
const BookingConfirmation = ({
  booking,
  barbershop,
  isGuest,
  onNewBooking,
}: BookingConfirmationProps) => {
  const headingRef = useRef<HTMLHeadingElement>(null)
  const inAppBrowser = useInAppBrowser()

  // A confirmação entra no lugar do formulário: leva o foco (e a tela) para o
  // título, para quem estava lá embaixo no Confirmar ver o resultado.
  useEffect(() => {
    headingRef.current?.focus()
    headingRef.current?.scrollIntoView({ block: "start", behavior: "smooth" })
  }, [])

  const shareable = {
    date: booking.date,
    durationMinutes: booking.durationMinutes,
    serviceNames: booking.serviceNames,
    barbershopName: barbershop.name,
    address: barbershop.address,
    clientName: booking.clientName,
  }

  return (
    <Card>
      <CardContent className="space-y-5 p-5">
        <div className="flex items-start gap-3">
          <CheckCircle2Icon
            className="mt-0.5 size-6 shrink-0 text-[var(--brand-gold)]"
            aria-hidden="true"
          />
          <div className="min-w-0">
            <h3
              ref={headingRef}
              tabIndex={-1}
              className="font-display scroll-mt-4 text-xl font-bold outline-none"
            >
              Agendamento confirmado!
            </h3>
            <p className="text-muted-foreground text-sm">
              Te esperamos na {barbershop.name}.
            </p>
          </div>
        </div>

        <div className="space-y-3 rounded-lg border border-[var(--brand-gold-border)] p-4">
          <SummaryRow label="Serviços">{booking.serviceNames}</SummaryRow>
          <SummaryRow label="Data">{formatBookingDay(booking.date)}</SummaryRow>
          <SummaryRow label="Horário">
            {formatInBarbershopTz(booking.date, "HH:mm")} às{" "}
            {formatBookingEnd(booking.date, booking.durationMinutes)}
          </SummaryRow>
          <SummaryRow label="Duração">
            {formatDuration(booking.durationMinutes)}
          </SummaryRow>
          {booking.barberName && (
            <SummaryRow label="Barbeiro">{booking.barberName}</SummaryRow>
          )}
          <SummaryRow label="Total">
            <span className="font-bold">{formatPrice(booking.totalPrice)}</span>
          </SummaryRow>
          {barbershop.address && (
            <div className="flex items-start gap-2 pt-1">
              <MapPinIcon
                className="mt-0.5 size-4 shrink-0 text-[var(--brand-gold)]"
                aria-hidden="true"
              />
              <p className="min-w-0 text-sm break-words">
                {barbershop.address}
              </p>
            </div>
          )}
        </div>

        <p
          role="note"
          className="rounded-lg bg-[var(--brand-gold)]/10 p-4 text-sm font-semibold text-[var(--brand-gold)]"
        >
          Guarde este link: é a forma de ver ou cancelar seu agendamento sem
          conta.
          {inAppBrowser && (
            <>
              {" "}
              Salve agora (copie, mande no WhatsApp ou ponha na agenda): neste
              navegador ele pode ser apagado.
            </>
          )}
        </p>

        <BookingShareActions
          token={booking.token}
          booking={shareable}
          whatsAppNumber={barbershop.whatsAppNumber}
          showViewLink
        />

        {isGuest && <GoogleLinkPrompt token={booking.token} />}

        <Button
          type="button"
          variant="ghost"
          className="h-11 w-full"
          onClick={onNewBooking}
        >
          Fazer outro agendamento
        </Button>
      </CardContent>
    </Card>
  )
}

export default BookingConfirmation
