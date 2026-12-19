"use client"

import { CopyIcon, ExternalLinkIcon } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { toast } from "sonner"
import {
  chromeIntentUrl,
  type InAppBrowserPlatform,
} from "../../_lib/in-app-browser"
import { Button } from "./button"

/** Texto do aviso no topo do fluxo de agendar. */
export const OPEN_IN_BROWSER_MESSAGE =
  "Para agendar e guardar seu horário, abra no navegador do celular."

const MENU_INSTRUCTION =
  "Toque nos três pontinhos e escolha Abrir no navegador."

/** Para outro endereço que não a página atual, o menu não serve. */
const COPY_INSTRUCTION = "Toque em Copiar link e cole no navegador do celular."

/** Tempo para o Chrome abrir antes de mostrar a instrução do menu. */
const INTENT_FALLBACK_MS = 1500

/**
 * Copia com a API da área de transferência e, sem ela (ou sem permissão),
 * com o `execCommand` antigo, que os navegadores embutidos ainda aceitam.
 */
const copyText = async (text: string): Promise<boolean> => {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    // Segue para o método antigo.
  }
  try {
    const textarea = document.createElement("textarea")
    textarea.value = text
    textarea.setAttribute("readonly", "")
    textarea.style.position = "fixed"
    textarea.style.opacity = "0"
    document.body.appendChild(textarea)
    textarea.select()
    textarea.setSelectionRange(0, text.length)
    const copied = document.execCommand("copy")
    document.body.removeChild(textarea)
    return copied
  } catch {
    return false
  }
}

interface OpenInBrowserActionsProps {
  platform: InAppBrowserPlatform
  /**
   * Endereço (ou caminho) a abrir ou copiar; padrão é a página atual. Com
   * outro endereço, a instrução é copiar e colar, porque o menu do app abre
   * a página atual.
   */
  url?: string
}

/**
 * Como sair do navegador embutido: no Android, o botão "Abrir no Chrome"
 * (`intent://`); no iPhone, a instrução do menu e o "Copiar link". Se o
 * Chrome não abrir, o Android cai na mesma instrução.
 */
export const OpenInBrowserActions = ({
  platform,
  url,
}: OpenInBrowserActionsProps) => {
  const [showMenuInstruction, setShowMenuInstruction] = useState(
    platform !== "android",
  )
  // Sem área de transferência nenhuma: o link aparece para copiar à mão.
  const [manualCopyUrl, setManualCopyUrl] = useState<string | null>(null)
  const fallbackTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(
    () => () => {
      if (fallbackTimer.current) clearTimeout(fallbackTimer.current)
    },
    [],
  )

  const targetUrl = () =>
    new URL(url ?? window.location.href, window.location.href).href

  const handleOpenInChrome = () => {
    const intent = chromeIntentUrl(targetUrl())
    if (!intent) {
      setShowMenuInstruction(true)
      return
    }
    window.location.href = intent
    // Se o Chrome abriu, a página fica escondida; ainda visível depois do
    // prazo, a intenção não funcionou.
    if (fallbackTimer.current) clearTimeout(fallbackTimer.current)
    fallbackTimer.current = setTimeout(() => {
      if (document.visibilityState === "visible") setShowMenuInstruction(true)
    }, INTENT_FALLBACK_MS)
  }

  const handleCopy = async () => {
    const link = targetUrl()
    if (await copyText(link)) {
      setManualCopyUrl(null)
      toast.success("Link copiado! Cole no navegador do celular.")
    } else {
      setManualCopyUrl(link)
      toast.error("Não deu para copiar. Segure o link abaixo e copie.")
    }
  }

  return (
    <div className="space-y-3">
      {platform === "android" && (
        <Button
          type="button"
          onClick={handleOpenInChrome}
          className="h-11 w-full gap-2 font-bold"
        >
          <ExternalLinkIcon aria-hidden="true" />
          Abrir no Chrome
        </Button>
      )}

      {showMenuInstruction && (
        <>
          <p className="text-sm">{url ? COPY_INSTRUCTION : MENU_INSTRUCTION}</p>
          <Button
            type="button"
            variant="outline"
            onClick={handleCopy}
            className="h-11 w-full gap-2"
          >
            <CopyIcon aria-hidden="true" />
            Copiar link
          </Button>
        </>
      )}

      {manualCopyUrl && (
        <input
          readOnly
          value={manualCopyUrl}
          aria-label="Link desta página"
          onFocus={(event) => event.currentTarget.select()}
          className="border-input w-full rounded-md border bg-transparent px-3 py-2 text-sm"
        />
      )}
    </div>
  )
}

interface OpenInBrowserNoticeProps {
  platform: InAppBrowserPlatform
}

/**
 * Aviso no topo do fluxo de agendar, só em navegador embutido. "Continuar
 * mesmo assim" fecha o aviso e segue como visitante: nada é bloqueado e a
 * escolha não é guardada (volta na próxima visita).
 */
export const OpenInBrowserNotice = ({ platform }: OpenInBrowserNoticeProps) => {
  const [dismissed, setDismissed] = useState(false)
  if (dismissed) return null

  return (
    <div
      role="region"
      aria-label="Abrir no navegador"
      className="space-y-3 rounded-lg border border-[var(--brand-gold)] bg-[var(--brand-gold)]/10 p-4"
    >
      <p className="text-sm font-semibold">{OPEN_IN_BROWSER_MESSAGE}</p>
      <OpenInBrowserActions platform={platform} />
      <button
        type="button"
        onClick={() => setDismissed(true)}
        className="text-muted-foreground mx-auto block py-1 text-xs underline underline-offset-2"
      >
        Continuar mesmo assim
      </button>
    </div>
  )
}
