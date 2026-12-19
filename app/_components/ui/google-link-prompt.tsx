"use client"

import { signIn } from "next-auth/react"
import { useInAppBrowser } from "../../_hooks/use-in-app-browser"
import { bookingLinkPath } from "../../_lib/booking-link"
import { rememberGuestToken } from "../../_lib/guest-bookings-storage"
import { Button } from "./button"
import GoogleIcon from "./google-icon"
import { OpenInBrowserActions } from "./open-in-browser"

interface GoogleLinkPromptProps {
  /** Agendamento a vincular depois do login. */
  token: string
}

/**
 * Convite discreto para entrar com o Google e ter o agendamento na conta.
 *
 * O token vai para o armazenamento do aparelho antes do login, e não para a
 * URL de retorno: depois do login a home vincula os agendamentos que o
 * aparelho lembra (`claimGuestBookings`). Assim o token não passa pelo fluxo
 * de autenticação nem por cookie de retorno.
 *
 * Em navegador embutido (Instagram...) o Google recusa o login: no lugar do
 * botão vai a orientação de abrir o link do agendamento no navegador do
 * celular, onde dá para entrar e vincular.
 */
const GoogleLinkPrompt = ({ token }: GoogleLinkPromptProps) => {
  const inAppBrowser = useInAppBrowser()
  const handleClick = () => {
    rememberGuestToken(token)
    void signIn("google", { redirectTo: "/" })
  }

  if (inAppBrowser) {
    return (
      <div className="space-y-3 rounded-lg border border-[var(--brand-gold-border)] p-4">
        <p className="text-muted-foreground text-sm">
          Para ter este agendamento na sua conta do Google, abra o link dele no
          navegador do celular.
        </p>
        <OpenInBrowserActions
          platform={inAppBrowser.platform}
          url={bookingLinkPath(token)}
        />
      </div>
    )
  }

  return (
    <div className="space-y-2 rounded-lg border border-[var(--brand-gold-border)] p-4">
      <p className="text-muted-foreground text-sm">
        Entrar com o Google para ver este agendamento em qualquer aparelho.
      </p>
      <Button
        type="button"
        onClick={handleClick}
        className="h-11 w-full gap-2 bg-[var(--brand-cream)] font-bold text-[var(--brand-moss)] hover:bg-[var(--brand-cream)]/90"
      >
        <GoogleIcon className="size-[18px]" />
        Entrar com o Google
      </Button>
    </div>
  )
}

export default GoogleLinkPrompt
