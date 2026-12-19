"use client"

import { signIn } from "next-auth/react"
import { useInAppBrowser } from "../../_hooks/use-in-app-browser"
import { GUEST_BOOKING_LIMIT_MESSAGE } from "../../_lib/booking-limits"
import { Button } from "./button"
import GoogleIcon from "./google-icon"
import { OpenInBrowserActions } from "./open-in-browser"

interface BookingLoginNoticeProps {
  /** Texto do aviso; padrão é a mensagem do limite do visitante. */
  message?: string
  /** Roda antes de sair para o Google (guarda a escolha em andamento). */
  onBeforeSignIn?: () => void
}

/**
 * Aviso do limite do visitante com o botão de entrar com o Google.
 *
 * Volta para a home, onde fica o fluxo de agendar. Lá, os agendamentos que o
 * aparelho lembra são vinculados à conta (`GuestBookingsSection` →
 * `claimGuestBookings`) e a escolha guardada em `onBeforeSignIn` é
 * restaurada.
 *
 * Em navegador embutido (Instagram...) o Google recusa o login (403
 * `disallowed_useragent`): no lugar do botão vai a orientação de abrir no
 * navegador do celular.
 */
const BookingLoginNotice = ({
  message = GUEST_BOOKING_LIMIT_MESSAGE,
  onBeforeSignIn,
}: BookingLoginNoticeProps) => {
  const inAppBrowser = useInAppBrowser()
  const handleClick = () => {
    onBeforeSignIn?.()
    void signIn("google", { redirectTo: "/" })
  }

  return (
    <div
      role="alert"
      className="space-y-3 rounded-lg border border-[var(--brand-gold-border)] p-4"
    >
      <p className="text-sm">{message}</p>
      {inAppBrowser ? (
        <>
          <p className="text-muted-foreground text-sm">
            Para entrar com o Google, abra no navegador do celular.
          </p>
          <OpenInBrowserActions platform={inAppBrowser.platform} />
        </>
      ) : (
        <Button
          type="button"
          onClick={handleClick}
          className="h-11 w-full gap-2 bg-[var(--brand-cream)] font-bold text-[var(--brand-moss)] hover:bg-[var(--brand-cream)]/90"
        >
          <GoogleIcon className="size-[18px]" />
          Entrar com o Google
        </Button>
      )}
    </div>
  )
}

export default BookingLoginNotice
