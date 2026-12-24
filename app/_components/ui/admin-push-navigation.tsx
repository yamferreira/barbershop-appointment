"use client"

import { useEffect } from "react"
import { useRouter } from "next/navigation"
import {
  PUSH_OPEN_MESSAGE,
  sanitizeAdminPushUrl,
} from "@/app/_lib/admin-push-url"

/**
 * Painel já aberto + toque num aviso push: o service worker (public/sw.js)
 * foca esta janela e manda o endereço por mensagem. Aqui a navegação é a do
 * próprio app (sem recarregar a página), e a resposta pela porta diz ao
 * service worker que deu certo; sem resposta, ele tenta `navigate()` e, por
 * fim, abre uma janela nova.
 *
 * Fica no layout do admin, então vale para qualquer tela do painel.
 */
const AdminPushNavigation = () => {
  const router = useRouter()

  useEffect(() => {
    if (!("serviceWorker" in navigator)) return
    const container = navigator.serviceWorker

    const onMessage = (event: MessageEvent) => {
      const message = event.data as { type?: unknown; url?: unknown } | null
      if (!message || message.type !== PUSH_OPEN_MESSAGE) return
      // Só do service worker deste site.
      if (event.origin && event.origin !== window.location.origin) return

      const url = sanitizeAdminPushUrl(message.url, window.location.origin)
      event.ports[0]?.postMessage({ ok: true })
      router.push(url, { scroll: false })
    }

    container.addEventListener("message", onMessage)
    // Com addEventListener, as mensagens só chegam depois disto.
    container.startMessages()
    return () => container.removeEventListener("message", onMessage)
  }, [router])

  return null
}

export default AdminPushNavigation
