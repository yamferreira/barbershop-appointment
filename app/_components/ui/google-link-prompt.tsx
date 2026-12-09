"use client"

import { signIn } from "next-auth/react"
import { rememberGuestToken } from "../../_lib/guest-bookings-storage"
import { Button } from "./button"
import GoogleIcon from "./google-icon"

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
 */
const GoogleLinkPrompt = ({ token }: GoogleLinkPromptProps) => {
  const handleClick = () => {
    rememberGuestToken(token)
    void signIn("google", { redirectTo: "/" })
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
