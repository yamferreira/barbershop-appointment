"use client"

import {
  CalendarPlusIcon,
  CopyIcon,
  ExternalLinkIcon,
  MessageCircleIcon,
  Share2Icon,
} from "lucide-react"
import Link from "next/link"
import { useEffect, useState } from "react"
import { toast } from "sonner"
import { bookingIcsPath, bookingLinkPath } from "../../_lib/booking-link"
import {
  googleCalendarUrl,
  type ShareableBooking,
  whatsAppBookingUrl,
} from "../../_lib/booking-share"
import { Button } from "./button"

interface BookingShareActionsProps {
  token: string
  booking: ShareableBooking
  /** 55 + DDD + número; sem número, o botão do WhatsApp não aparece. */
  whatsAppNumber: string | null
  /** Botão "Ver ou cancelar meu agendamento" (tela de confirmação). */
  showViewLink?: boolean
  /** "Copiar link" e "Compartilhar" (o link privado). */
  showLinkSharing?: boolean
}

/**
 * Altura de 44 px e texto que quebra linha em vez de estourar: os rótulos
 * são longos para a tela de 360 px.
 */
const actionClassName = "h-auto min-h-11 w-full whitespace-normal py-2"

/**
 * Botões para levar o agendamento para fora do site.
 *
 * Só o "Copiar link" e o "Compartilhar" levam o link privado, e só quando o
 * próprio cliente aperta. Google Agenda, .ics e WhatsApp vão sem o token: o
 * que entra nesses serviços fica guardado lá.
 */
const BookingShareActions = ({
  token,
  booking,
  whatsAppNumber,
  showViewLink = false,
  showLinkSharing = true,
}: BookingShareActionsProps) => {
  // `navigator.share` só existe no navegador (e não em todos): decidido depois
  // de montar, para o HTML do servidor e o primeiro render baterem.
  const [canShare, setCanShare] = useState(false)
  useEffect(() => {
    setCanShare(
      typeof navigator !== "undefined" && typeof navigator.share === "function",
    )
  }, [])

  const linkPath = bookingLinkPath(token)
  const absoluteLink = () => `${window.location.origin}${linkPath}`

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(absoluteLink())
      toast.success("Link copiado!")
    } catch {
      toast.error("Não deu para copiar. Abra o agendamento e copie o endereço.")
    }
  }

  const handleShare = async () => {
    try {
      await navigator.share({
        title: "Meu agendamento",
        text: `${booking.barbershopName}: ${booking.serviceNames}`,
        url: absoluteLink(),
      })
    } catch (error) {
      // Fechar a janela de compartilhar não é erro.
      if (error instanceof DOMException && error.name === "AbortError") return
      toast.error("Não deu para compartilhar. Use o Copiar link.")
    }
  }

  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      {showViewLink && (
        // Respiro lateral menor que o dos outros botões: com a Inter, o rótulo
        // cabe numa linha só a partir de 360 px de largura.
        <Button
          asChild
          className={`${actionClassName} gap-1.5 px-2 font-bold has-[>svg]:px-2 sm:col-span-2`}
        >
          <Link href={linkPath} prefetch={false}>
            <ExternalLinkIcon aria-hidden="true" />
            Ver ou cancelar meu agendamento
          </Link>
        </Button>
      )}

      {showLinkSharing && (
        <Button
          type="button"
          variant="outline"
          className={actionClassName}
          onClick={handleCopy}
        >
          <CopyIcon aria-hidden="true" />
          Copiar link
        </Button>
      )}

      {showLinkSharing && canShare && (
        <Button
          type="button"
          variant="outline"
          className={actionClassName}
          onClick={handleShare}
        >
          <Share2Icon aria-hidden="true" />
          Compartilhar
        </Button>
      )}

      <Button asChild variant="outline" className={actionClassName}>
        <a href={bookingIcsPath(token)}>
          <CalendarPlusIcon aria-hidden="true" />
          Adicionar à agenda
        </a>
      </Button>

      <Button asChild variant="outline" className={actionClassName}>
        <a
          href={googleCalendarUrl(booking)}
          target="_blank"
          rel="noopener noreferrer"
        >
          <CalendarPlusIcon aria-hidden="true" />
          Google Agenda
        </a>
      </Button>

      {whatsAppNumber && (
        <Button
          asChild
          variant="outline"
          className={`${actionClassName} sm:col-span-2`}
        >
          <a
            href={whatsAppBookingUrl(whatsAppNumber, booking)}
            target="_blank"
            rel="noopener noreferrer"
          >
            <MessageCircleIcon aria-hidden="true" />
            Avisar o Luiz no WhatsApp
          </a>
        </Button>
      )}
    </div>
  )
}

export default BookingShareActions
