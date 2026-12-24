"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import {
  ArrowLeftIcon,
  BellIcon,
  CalendarDaysIcon,
  CalendarRangeIcon,
  ClockIcon,
  LayoutDashboardIcon,
  ScissorsIcon,
} from "lucide-react"
import { cn } from "@/app/_lib/utils"
import NobreLogo from "./nobre-logo"

interface NavItem {
  href: string
  label: string
  icon: typeof LayoutDashboardIcon
  /** Outras seções que acendem a mesma aba. */
  also?: string[]
}

const items: NavItem[] = [
  { href: "/admin", label: "Painel", icon: LayoutDashboardIcon },
  {
    href: "/admin/agendamentos",
    label: "Agendamentos",
    icon: CalendarDaysIcon,
  },
  // Funcionamento e Bloqueios dividem a aba, com um seletor no topo das duas
  // páginas: uma sexta aba não cabe em 320px.
  {
    href: "/admin/horarios",
    label: "Horários",
    icon: ClockIcon,
    also: ["/admin/bloqueios"],
  },
  { href: "/admin/calendario", label: "Calendário", icon: CalendarRangeIcon },
  { href: "/admin/servicos", label: "Serviços", icon: ScissorsIcon },
]

const matches = (pathname: string, href: string) =>
  pathname === href || pathname.startsWith(`${href}/`)

/**
 * "/admin" só fica ativo nele mesmo (senão estaria ativo em todas as páginas);
 * as outras seções valem também para subcaminhos e para as seções em `also`.
 */
const isActive = (pathname: string, { href, also = [] }: NavItem) =>
  href === "/admin"
    ? pathname === href
    : [href, ...also].some((path) => matches(pathname, path))

/**
 * Cabeçalho e navegação de /admin, no verde da marca como o header do site.
 *
 * No celular as cinco seções ficam numa linha de abas de largura igual, com o
 * ícone em cima do texto; a partir de `sm` o ícone vai para o lado. "Voltar ao
 * site" e o sino de Notificações ficam na linha do logo, separados das
 * seções.
 */
const NOTIFICATIONS_HREF = "/admin/notificacoes"

const AdminNav = () => {
  const pathname = usePathname()
  const notificationsActive = matches(pathname, NOTIFICATIONS_HREF)

  return (
    <header className="sticky top-0 z-40 border-b border-[var(--brand-gold-line)] bg-[var(--brand-moss)] text-[var(--brand-cream)]">
      <div className="flex items-center justify-between gap-3 px-4 pt-3">
        <Link
          href="/admin"
          className="flex items-center gap-3"
          aria-label="Nobre · Painel do barbeiro"
        >
          <NobreLogo size="sm" priority />
          <span className="hidden text-xs font-medium text-[var(--brand-cream-muted)] sm:inline">
            Painel do barbeiro
          </span>
        </Link>

        <div className="flex items-center gap-1">
          {/* Notificações fica fora das abas: uma sexta aba não cabe em
              320px, e é uma tela de configurar uma vez. */}
          <Link
            href={NOTIFICATIONS_HREF}
            aria-label="Notificações"
            title="Notificações"
            aria-current={notificationsActive ? "page" : undefined}
            className={cn(
              "flex size-10 items-center justify-center rounded-md transition-colors hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-[var(--brand-gold)] focus-visible:outline-none",
              notificationsActive
                ? "text-[var(--brand-gold)]"
                : "text-[var(--brand-cream-muted)] hover:text-[var(--brand-cream)]",
            )}
          >
            <BellIcon className="size-5" aria-hidden="true" />
          </Link>

          <Link
            href="/"
            className="flex items-center gap-1 rounded-md px-2 py-2 text-xs font-medium text-[var(--brand-cream-muted)] transition-colors hover:bg-white/10 hover:text-[var(--brand-cream)] focus-visible:ring-2 focus-visible:ring-[var(--brand-gold)] focus-visible:outline-none sm:text-sm"
          >
            <ArrowLeftIcon className="size-4" aria-hidden="true" />
            Voltar ao site
          </Link>
        </div>
      </div>

      <nav aria-label="Seções do painel">
        <ul className="grid grid-cols-5 px-2 sm:flex sm:gap-1 sm:px-4">
          {items.map((item) => {
            const { href, label, icon: Icon } = item
            const active = isActive(pathname, item)
            return (
              <li key={href} className="min-w-0">
                <Link
                  href={href}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "flex min-h-12 flex-col items-center justify-center gap-1 border-b-2 px-1 pt-1.5 pb-2 text-[11px] font-medium transition-colors focus-visible:bg-white/10 focus-visible:outline-none sm:flex-row sm:gap-2 sm:px-3 sm:text-sm",
                    active
                      ? "border-[var(--brand-gold)] text-[var(--brand-gold)]"
                      : "border-transparent text-[var(--brand-cream-muted)] hover:text-[var(--brand-cream)]",
                  )}
                >
                  <Icon className="size-[18px] shrink-0" aria-hidden="true" />
                  <span className="max-w-full truncate">{label}</span>
                </Link>
              </li>
            )
          })}
        </ul>
      </nav>
    </header>
  )
}

export default AdminNav
