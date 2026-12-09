"use client"

import { useState, useTransition } from "react"
import { toast } from "sonner"
import { reopenBooking } from "@/app/admin/agendamentos/actions"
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

interface ReopenBookingDialogProps {
  bookingId: string
}

/** "Reabrir" de um agendamento concluído, com confirmação. */
const ReopenBookingDialog = ({ bookingId }: ReopenBookingDialogProps) => {
  const [open, setOpen] = useState(false)
  const [isPending, startTransition] = useTransition()

  const handleConfirm = () => {
    startTransition(async () => {
      try {
        const result = await reopenBooking(bookingId)
        if (!result.success) {
          toast.error(result.message)
          return
        }
        toast.success("Agendamento reaberto.")
        setOpen(false)
      } catch {
        toast.error("Não foi possível reabrir agora. Tente de novo.")
      }
    })
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline">
          Reabrir
        </Button>
      </DialogTrigger>

      <DialogContent className="w-[90%] rounded-lg">
        <DialogHeader>
          <DialogTitle>Reabrir agendamento?</DialogTitle>
          <DialogDescription>
            O agendamento volta para Confirmado, com as opções de concluir,
            cancelar e remarcar.
          </DialogDescription>
        </DialogHeader>

        <DialogFooter className="grid grid-cols-2 gap-3">
          <DialogClose asChild>
            <Button variant="secondary" className="w-full">
              Voltar
            </Button>
          </DialogClose>
          <Button
            className="w-full"
            onClick={handleConfirm}
            disabled={isPending}
          >
            {isPending ? "Reabrindo..." : "Reabrir"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export default ReopenBookingDialog
