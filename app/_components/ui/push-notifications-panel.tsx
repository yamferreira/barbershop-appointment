"use client"

import {
  BellOffIcon,
  BellRingIcon,
  CheckCircle2Icon,
  Loader2Icon,
  SendIcon,
} from "lucide-react"
import { useEffect, useRef, useState, type ReactNode } from "react"
import { toast } from "sonner"
import {
  removePushSubscription,
  savePushSubscription,
  sendTestPush,
} from "@/app/admin/notificacoes/actions"
import {
  base64UrlToBytes,
  isAppleMobile,
  type PushState,
  resolvePushState,
  sameKey,
} from "@/app/_lib/push-support"
import { Button } from "./button"

/** Escopo do service worker: o mesmo do manifest do painel. */
const SW_SCOPE = "/admin"

interface PushNotificationsPanelProps {
  /** Chave pública VAPID, ou `null` se o servidor não estiver configurado. */
  vapidPublicKey: string | null
}

type Platform = "ios" | "android" | "desktop"

const hasPushApis = () =>
  "serviceWorker" in navigator &&
  "PushManager" in window &&
  "Notification" in window

const isStandalone = () =>
  window.matchMedia("(display-mode: standalone)").matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true

/**
 * Ativa, testa e desativa os avisos deste aparelho. Tudo depende do
 * navegador, então a tela só decide o que mostrar depois de montar (o HTML do
 * servidor mostra "Verificando...").
 *
 * O pedido de permissão sai do toque em "Ativar avisos", e é a primeira coisa
 * do clique: o Safari recusa o pedido se algo for esperado antes dele.
 */
const PushNotificationsPanel = ({
  vapidPublicKey,
}: PushNotificationsPanelProps) => {
  const [state, setState] = useState<PushState | "checking">("checking")
  const [platform, setPlatform] = useState<Platform>("desktop")
  const [busy, setBusy] = useState<"enable" | "test" | "disable" | null>(null)
  const registrationRef = useRef<ServiceWorkerRegistration | null>(null)

  useEffect(() => {
    let cancelled = false

    const detect = async () => {
      const userAgent = navigator.userAgent
      const maxTouchPoints = navigator.maxTouchPoints ?? 0
      setPlatform(
        isAppleMobile(userAgent, maxTouchPoints)
          ? "ios"
          : /Android/.test(userAgent)
            ? "android"
            : "desktop",
      )

      const supported = hasPushApis()
      const permission =
        "Notification" in window ? Notification.permission : null
      let subscribed = false

      if (supported && vapidPublicKey) {
        try {
          const registration = await navigator.serviceWorker.register(
            "/sw.js",
            {
              scope: SW_SCOPE,
            },
          )
          registrationRef.current = registration
          let subscription = await registration.pushManager.getSubscription()
          // Feita com outra chave VAPID (as chaves foram trocadas): não
          // recebe mais nada. Sai, e a tela oferece ativar de novo.
          if (
            subscription &&
            !sameKey(
              subscription.options.applicationServerKey,
              base64UrlToBytes(vapidPublicKey),
            )
          ) {
            await subscription.unsubscribe()
            subscription = null
          }
          if (subscription && permission === "granted") {
            subscribed = true
            // Garante a assinatura no banco, ligada a quem está logado.
            await savePushSubscription(subscription.toJSON())
          }
        } catch {
          // Sem service worker (modo anônimo, por exemplo): segue sem
          // assinatura, e "Ativar avisos" tenta de novo.
        }
      }

      if (cancelled) return
      setState(
        resolvePushState({
          configured: vapidPublicKey !== null,
          userAgent,
          maxTouchPoints,
          standalone: isStandalone(),
          hasServiceWorker: "serviceWorker" in navigator,
          hasPushManager: "PushManager" in window,
          hasNotification: "Notification" in window,
          permission,
          subscribed,
        }),
      )
    }

    detect()
    return () => {
      cancelled = true
    }
  }, [vapidPublicKey])

  const getRegistration = async () => {
    if (!registrationRef.current) {
      registrationRef.current = await navigator.serviceWorker.register(
        "/sw.js",
        {
          scope: SW_SCOPE,
        },
      )
    }
    // `subscribe` precisa do service worker já ativo.
    await navigator.serviceWorker.ready
    return registrationRef.current
  }

  const handleEnable = async () => {
    if (!vapidPublicKey || busy) return
    setBusy("enable")
    try {
      const permission = await Notification.requestPermission()
      if (permission !== "granted") {
        setState(permission === "denied" ? "denied" : "can-enable")
        if (permission !== "denied")
          toast.error("A permissão não foi concedida.")
        return
      }

      const registration = await getRegistration()
      const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: base64UrlToBytes(vapidPublicKey),
      })
      const result = await savePushSubscription(subscription.toJSON())
      if (!result.success) {
        await subscription.unsubscribe()
        toast.error(result.message)
        return
      }
      setState("enabled")
      toast.success("Avisos ativados neste aparelho.")
    } catch {
      toast.error("Não deu para ativar os avisos. Tente de novo.")
    } finally {
      setBusy(null)
    }
  }

  const currentSubscription = async () => {
    const registration = await getRegistration()
    return registration.pushManager.getSubscription()
  }

  const handleTest = async () => {
    if (busy) return
    setBusy("test")
    try {
      const subscription = await currentSubscription()
      if (!subscription) {
        setState("can-enable")
        toast.error(
          "Este aparelho não está com os avisos ativos. Ative de novo.",
        )
        return
      }
      const result = await sendTestPush(subscription.endpoint)
      if (result.success) {
        toast.success("Teste enviado. A notificação deve chegar em instantes.")
        return
      }
      if (result.reason === "expired" || result.reason === "not-registered") {
        await subscription.unsubscribe()
        setState("can-enable")
      }
      toast.error(result.message)
    } catch {
      toast.error("Não deu para enviar o teste. Tente de novo.")
    } finally {
      setBusy(null)
    }
  }

  const handleDisable = async () => {
    if (busy) return
    setBusy("disable")
    try {
      const subscription = await currentSubscription()
      if (subscription) {
        const { endpoint } = subscription
        await subscription.unsubscribe()
        await removePushSubscription(endpoint)
      }
      setState("can-enable")
      toast.success("Avisos desativados neste aparelho.")
    } catch {
      toast.error("Não deu para desativar. Tente de novo.")
    } finally {
      setBusy(null)
    }
  }

  return (
    <section
      aria-labelledby="push-device"
      aria-busy={state === "checking" || busy !== null}
      className="bg-card space-y-3 rounded-lg border p-4"
    >
      <h2 id="push-device" className="font-semibold">
        Neste aparelho
      </h2>
      <div aria-live="polite" className="space-y-3 text-sm">
        {renderState({
          state,
          platform,
          busy,
          onEnable: handleEnable,
          onTest: handleTest,
          onDisable: handleDisable,
        })}
      </div>
    </section>
  )
}

interface RenderStateArgs {
  state: PushState | "checking"
  platform: Platform
  busy: "enable" | "test" | "disable" | null
  onEnable: () => void
  onTest: () => void
  onDisable: () => void
}

const Steps = ({ children }: { children: ReactNode }) => (
  <ol className="list-decimal space-y-1.5 pl-5">{children}</ol>
)

const Spinner = () => (
  <Loader2Icon className="animate-spin" aria-hidden="true" />
)

const renderState = ({
  state,
  platform,
  busy,
  onEnable,
  onTest,
  onDisable,
}: RenderStateArgs) => {
  switch (state) {
    case "checking":
      return <p className="text-muted-foreground">Verificando este aparelho…</p>

    case "unconfigured":
      return (
        <p className="text-muted-foreground">
          As notificações ainda não estão configuradas no servidor.
        </p>
      )

    case "in-app-browser":
      return (
        <p>
          Este navegador de dentro de outro app não recebe notificações. Abra o
          painel no <strong>Chrome</strong> (Android) ou no{" "}
          <strong>Safari</strong> (iPhone).
        </p>
      )

    case "ios-outdated":
      return (
        <p>
          Para receber avisos, atualize o iPhone para o iOS 16.4 ou mais novo em{" "}
          <strong>Ajustes → Geral → Atualização de Software</strong>.
        </p>
      )

    case "ios-add-to-home-screen":
      return (
        <>
          <p>
            No iPhone, os avisos só chegam pelo painel instalado na Tela de
            Início:
          </p>
          <Steps>
            <li>
              No <strong>Safari</strong>, toque em <strong>Compartilhar</strong>{" "}
              (o quadrado com a seta para cima).
            </li>
            <li>
              Toque em <strong>Adicionar à Tela de Início</strong> e depois em{" "}
              <strong>Adicionar</strong>.
            </li>
            <li>
              Abra o painel pelo ícone novo <strong>Nobre</strong> na Tela de
              Início. Se pedir, entre com a sua conta de novo.
            </li>
            <li>
              Volte aqui (o sino no topo do painel) e toque em{" "}
              <strong>Ativar avisos</strong>.
            </li>
          </Steps>
        </>
      )

    case "unsupported":
      return (
        <p>
          Este navegador não recebe notificações. No Android, use o{" "}
          <strong>Chrome</strong>; no iPhone, o painel instalado na Tela de
          Início.
        </p>
      )

    case "denied":
      return (
        <>
          <p>
            As notificações deste site estão bloqueadas neste aparelho. Para
            liberar:
          </p>
          {platform === "ios" && (
            <Steps>
              <li>
                Abra <strong>Ajustes → Notificações → Nobre</strong>.
              </li>
              <li>
                Ligue <strong>Permitir Notificações</strong>.
              </li>
              <li>Volte ao painel e abra esta tela de novo.</li>
            </Steps>
          )}
          {platform === "android" && (
            <Steps>
              <li>
                No Chrome, toque no ícone à esquerda do endereço do site (ou em{" "}
                <strong>⋮ → Configurações → Configurações do site</strong>).
              </li>
              <li>
                Em <strong>Notificações</strong>, escolha{" "}
                <strong>Permitir</strong>.
              </li>
              <li>
                Se instalou o painel, confira também{" "}
                <strong>
                  Configurações do Android → Apps → Nobre → Notificações
                </strong>
                .
              </li>
              <li>Recarregue esta página.</li>
            </Steps>
          )}
          {platform === "desktop" && (
            <Steps>
              <li>Clique no ícone à esquerda do endereço do site.</li>
              <li>
                Em <strong>Notificações</strong>, escolha{" "}
                <strong>Permitir</strong>.
              </li>
              <li>Recarregue esta página.</li>
            </Steps>
          )}
        </>
      )

    case "can-enable":
      return (
        <>
          <p>
            Ative para receber os avisos do painel neste aparelho. O celular vai
            pedir permissão para mostrar notificações: toque em{" "}
            <strong>Permitir</strong>.
          </p>
          <Button type="button" onClick={onEnable} disabled={busy !== null}>
            {busy === "enable" ? (
              <Spinner />
            ) : (
              <BellRingIcon aria-hidden="true" />
            )}
            Ativar avisos
          </Button>
        </>
      )

    case "enabled":
      return (
        <>
          <p className="flex items-start gap-2">
            <CheckCircle2Icon
              className="mt-0.5 size-4 shrink-0 text-[var(--brand-gold)]"
              aria-hidden="true"
            />
            Os avisos estão ativos neste aparelho.
          </p>
          <div className="flex flex-wrap gap-3">
            <Button type="button" onClick={onTest} disabled={busy !== null}>
              {busy === "test" ? <Spinner /> : <SendIcon aria-hidden="true" />}
              Enviar teste
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={onDisable}
              disabled={busy !== null}
            >
              {busy === "disable" ? (
                <Spinner />
              ) : (
                <BellOffIcon aria-hidden="true" />
              )}
              Desativar
            </Button>
          </div>
        </>
      )
  }
}

export default PushNotificationsPanel
