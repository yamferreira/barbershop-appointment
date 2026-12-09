"use client"

import { useState } from "react"
import { toast } from "sonner"
import { cancelBookingByToken } from "../../_actions/cancel-booking-by-token"
import { forgetGuestTokens } from "../../_lib/guest-bookings-storage"
import { cn } from "../../_lib/utils"
import { Button } from "./button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "./dialog"

export type CancelByToken = typeof cancelBookingByToken

interface CancelByTokenDialogProps {
  token: string
  /** Depois de cancelar (ou de saber que já estava cancelado). */
  onCancelled?: () => void
  /** Troca a action (página temporária de testes visuais); padrão é a real. */
  cancel?: CancelByToken
  triggerClassName?: string
  triggerLabel?: string
}

/** Cancelar pelo link privado, com confirmação. */
const CancelByTokenDialog = ({
  token,
  onCancelled,
  cancel = cancelBookingByToken,
  triggerClassName,
  triggerLabel = "Cancelar agendamento",
}: CancelByTokenDialogProps) => {
  const [isOpen, setIsOpen] = useState(false)
  const [isCancelling, setIsCancelling] = useState(false)

  const handleConfirm = async () => {
    setIsCancelling(true)
    try {
      const result = await cancel(token)
      if (!result.success) {
        toast.error(result.message)
        return
      }
      toast.success(result.message)
      // Cancelado não aparece mais em "Seus agendamentos".
      forgetGuestTokens([token])
      setIsOpen(false)
      onCancelled?.()
    } catch {
      toast.error("Não foi possível cancelar agora. Tente de novo.")
    } finally {
      setIsCancelling(false)
    }
  }

  return (
    <Dialog open={isOpen} onOpenChange={setIsOpen}>
      <DialogTrigger asChild>
        <Button
          variant="outline"
          className={cn(
            "text-destructive hover:text-destructive h-11",
            triggerClassName,
          )}
        >
          {triggerLabel}
        </Button>
      </DialogTrigger>

      <DialogContent className="w-[90%] rounded-lg">
        <DialogHeader>
          <DialogTitle>Cancelar agendamento</DialogTitle>
          <DialogDescription>
            Tem certeza que deseja cancelar? O horário fica livre para outra
            pessoa e isso não pode ser desfeito.
          </DialogDescription>
        </DialogHeader>

        <DialogFooter className="grid grid-cols-2 gap-3">
          <DialogClose asChild>
            <Button variant="secondary" className="h-11 w-full">
              Voltar
            </Button>
          </DialogClose>
          <Button
            variant="destructive"
            className="h-11 w-full"
            onClick={handleConfirm}
            disabled={isCancelling}
            aria-busy={isCancelling || undefined}
          >
            {isCancelling ? "Cancelando…" : "Confirmar"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export default CancelByTokenDialog
