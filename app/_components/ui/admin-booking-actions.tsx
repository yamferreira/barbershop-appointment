"use client"

import { useEffect, useId, useState, useTransition } from "react"
import { toast } from "sonner"
import { updateBookingStatus } from "@/app/admin/agendamentos/actions"
import {
  canCompleteBooking,
  COMPLETE_AVAILABLE_HINT,
} from "@/app/_lib/booking-status"
import { Button } from "./button"

interface AdminBookingActionsProps {
  bookingId: string
  /** Início do agendamento: Concluir só a partir dele. */
  date: Date
  /**
   * Relógio do servidor na renderização. O primeiro render usa este valor,
   * igual no servidor e no navegador (sem divergência na hidratação); depois
   * vale o relógio do aparelho.
   */
  serverNow: number
  /** Outras ações na mesma linha (Remarcar). */
  children?: React.ReactNode
}

/** O maior atraso que o `setTimeout` aceita (~24,8 dias). */
const MAX_TIMEOUT = 2 ** 31 - 1

const AdminBookingActions = ({
  bookingId,
  date,
  serverNow,
  children,
}: AdminBookingActionsProps) => {
  const [isPending, startTransition] = useTransition()
  const [now, setNow] = useState(serverNow)
  const hintId = useId()

  const startMs = date.getTime()
  const canComplete = canCompleteBooking(
    { status: "CONFIRMADO", date },
    new Date(now),
  )

  // Libera o botão sozinho quando o horário chega, com a página aberta.
  useEffect(() => {
    setNow(Date.now())
    const wait = startMs - Date.now()
    if (wait <= 0 || wait > MAX_TIMEOUT) return
    const timer = setTimeout(() => setNow(Date.now()), wait + 50)
    return () => clearTimeout(timer)
  }, [startMs])

  const handleUpdateStatus = (status: "CONCLUIDO" | "CANCELADO") => {
    startTransition(async () => {
      const result = await updateBookingStatus(bookingId, status)
      if (!result.success) {
        toast.error(result.message)
        return
      }
      toast.success(
        status === "CONCLUIDO"
          ? "Agendamento concluído!"
          : "Agendamento cancelado!",
      )
    })
  }

  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant="outline"
          disabled={isPending || !canComplete}
          aria-describedby={canComplete ? undefined : hintId}
          title={canComplete ? undefined : COMPLETE_AVAILABLE_HINT}
          onClick={() => handleUpdateStatus("CONCLUIDO")}
        >
          Concluir
        </Button>
        <Button
          size="sm"
          variant="outline"
          className="text-destructive hover:text-destructive"
          disabled={isPending}
          onClick={() => handleUpdateStatus("CANCELADO")}
        >
          Cancelar
        </Button>
        {children}
      </div>
      {!canComplete && (
        <p id={hintId} className="text-muted-foreground text-xs">
          {COMPLETE_AVAILABLE_HINT}
        </p>
      )}
    </div>
  )
}

export default AdminBookingActions
