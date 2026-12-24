import type { Metadata, Viewport } from "next"
import { ReactNode } from "react"
import { requireBarbeiro } from "@/app/_lib/auth"
import AdminNav from "@/app/_components/ui/admin-nav"
import AdminPushNavigation from "@/app/_components/ui/admin-push-navigation"

// App do painel (PWA), só nas páginas de /admin: o manifest e o ícone da Tela
// de Início (app/admin/apple-icon.png) não aparecem no site público, que
// continua um site comum. O manifest tem escopo /admin e abre em /admin.
export const metadata: Metadata = {
  manifest: "/admin.webmanifest",
  appleWebApp: { capable: true, title: "Nobre", statusBarStyle: "black" },
}

export const viewport: Viewport = {
  themeColor: "#1E2A1C",
}

const AdminLayout = async ({ children }: { children: ReactNode }) => {
  await requireBarbeiro()

  return (
    <div className="bg-background text-foreground flex flex-1 flex-col">
      <AdminNav />
      <AdminPushNavigation />
      <div className="flex-1">{children}</div>
    </div>
  )
}

export default AdminLayout
