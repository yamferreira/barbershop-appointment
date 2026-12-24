"use client"

import { useEffect } from "react"
import { useSearchParams } from "next/navigation"
import {
  bookingElementId,
  HIGHLIGHT_PARAM,
  type HighlightState,
} from "@/app/_lib/booking-highlight"

/** Quanto o destaque fica na tela (o brilho pulsa 3× de 1 s e some). */
const HIGHLIGHT_MS = 3200
/** Com movimento reduzido, só o contorno, por um pouco mais de tempo. */
const REDUCED_MOTION_HIGHLIGHT_MS = 4000

/** Abre qualquer bloco recolhido (`<details>`) em volta do agendamento. */
const openCollapsedAncestors = (element: HTMLElement) => {
  for (
    let node = element.parentElement?.closest("details");
    node;
    node = node.parentElement?.closest("details")
  ) {
    node.open = true
  }
}

/** Tira o `?destaque=` da URL, sem navegar: recarregar não repete o brilho. */
const removeHighlightParam = () => {
  const url = new URL(window.location.href)
  if (!url.searchParams.has(HIGHLIGHT_PARAM)) return
  url.searchParams.delete(HIGHLIGHT_PARAM)
  window.history.replaceState(null, "", `${url.pathname}${url.search}`)
}

/**
 * Na agenda do dia, rola até o agendamento do aviso e dá o brilho dourado.
 *
 * O id vem do servidor só quando o agendamento está no dia (`state`), já
 * validado. O gatilho é o `?destaque=` da URL: depois do destaque ele sai da
 * URL, e um novo toque no aviso (mesmo do mesmo agendamento, com o painel
 * aberto) o põe de volta e destaca de novo.
 */
const BookingHighlighter = ({ state }: { state: HighlightState }) => {
  const param = useSearchParams().get(HIGHLIGHT_PARAM)
  const bookingId = state.kind === "found" ? state.bookingId : null

  useEffect(() => {
    if (!param) return

    const element =
      bookingId === param
        ? document.getElementById(bookingElementId(bookingId))
        : null
    if (!element) {
      // Não está no dia (a tela já mostra o aviso) ou o id não confere.
      removeHighlightParam()
      return
    }

    const reduceMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches
    openCollapsedAncestors(element)
    element.scrollIntoView({
      behavior: reduceMotion ? "auto" : "smooth",
      block: "center",
    })
    // Reinicia a animação se o mesmo card já estava brilhando.
    element.removeAttribute("data-highlight")
    void element.offsetWidth
    element.setAttribute("data-highlight", "true")

    const timer = window.setTimeout(
      () => {
        element.removeAttribute("data-highlight")
        removeHighlightParam()
      },
      reduceMotion ? REDUCED_MOTION_HIGHLIGHT_MS : HIGHLIGHT_MS,
    )
    return () => {
      window.clearTimeout(timer)
      element.removeAttribute("data-highlight")
    }
  }, [param, bookingId])

  return null
}

export default BookingHighlighter
