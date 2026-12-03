"use client"

import Link from "next/link"

const Footer = () => {
  // No navegador: o ano vira sozinho, sem depender de um novo deploy (as
  // páginas estáticas, como /privacidade, são geradas no build).
  const year = new Date().getFullYear()

  return (
    <footer className="border-t border-[var(--brand-gold-line)] bg-[var(--brand-moss)]">
      <div className="space-y-2 py-6 text-center text-sm text-[var(--brand-cream-muted)]">
        {/* Na virada do ano o HTML do servidor pode vir com o ano anterior;
            o navegador corrige sem aviso de hidratação. */}
        <p suppressHydrationWarning>
          © {year} Nobre Barbearia. Todos os direitos reservados.
        </p>
        <p>
          <Link
            href="/privacidade"
            className="underline underline-offset-2 hover:text-[var(--brand-cream)]"
          >
            Política de privacidade
          </Link>
        </p>
      </div>
    </footer>
  )
}

export default Footer
