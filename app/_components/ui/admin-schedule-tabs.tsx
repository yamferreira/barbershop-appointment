import Link from "next/link"
import { cn } from "@/app/_lib/utils"

const tabs = [
  { href: "/admin/horarios", label: "Funcionamento" },
  { href: "/admin/bloqueios", label: "Bloqueios" },
] as const

interface AdminScheduleTabsProps {
  active: (typeof tabs)[number]["href"]
}

/**
 * Seletor no topo de /admin/horarios e /admin/bloqueios. As duas páginas
 * dividem a aba "Horários" da barra do admin, para a barra não ganhar uma
 * sexta aba que não cabe no celular.
 */
const AdminScheduleTabs = ({ active }: AdminScheduleTabsProps) => (
  <nav
    aria-label="Horários"
    className="bg-secondary grid grid-cols-2 gap-1 rounded-lg p-1"
  >
    {tabs.map(({ href, label }) => {
      const selected = href === active
      return (
        <Link
          key={href}
          href={href}
          aria-current={selected ? "page" : undefined}
          className={cn(
            "rounded-md px-2 py-1.5 text-center text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:ring-[var(--brand-gold)] focus-visible:outline-none",
            selected
              ? "bg-brand text-brand-foreground shadow-sm"
              : "text-foreground/70 hover:text-foreground",
          )}
        >
          {label}
        </Link>
      )
    })}
  </nav>
)

export default AdminScheduleTabs
