import { requireBarbeiro } from "@/app/_lib/auth"
import { db } from "@/app/_lib/prisma"
import { getVapidPublicKey } from "@/app/_lib/web-push"
import PushNotificationsPanel from "@/app/_components/ui/push-notifications-panel"

// Contagem de aparelhos muda a cada ativação; nada de cache.
export const dynamic = "force-dynamic"

/**
 * Avisos no celular do barbeiro (Web Push). A página só entrega a chave
 * PÚBLICA VAPID; endpoint e chaves das assinaturas nunca saem do servidor
 * (a contagem abaixo não seleciona nenhum deles).
 */
const AdminNotificacoesPage = async () => {
  // Primeira linha, antes de qualquer consulta: a página confere o acesso
  // sozinha, sem depender do layout de /admin.
  const session = await requireBarbeiro()

  const deviceCount = await db.pushSubscription.count({
    where: { userId: session.user.id },
  })

  return (
    <div className="space-y-6 p-5">
      <div className="space-y-1">
        <h1 className="text-xl font-bold">Notificações</h1>
        <p className="text-muted-foreground text-sm">
          Receba os avisos do painel no celular, mesmo com o site fechado. Por
          enquanto só a notificação de teste é enviada.
        </p>
      </div>

      <PushNotificationsPanel vapidPublicKey={getVapidPublicKey()} />

      <p className="text-muted-foreground text-sm">
        {deviceCount === 0
          ? "Nenhum aparelho com avisos ativos na sua conta."
          : deviceCount === 1
            ? "Avisos ativos em 1 aparelho da sua conta."
            : `Avisos ativos em ${deviceCount} aparelhos da sua conta.`}
      </p>
    </div>
  )
}

export default AdminNotificacoesPage
