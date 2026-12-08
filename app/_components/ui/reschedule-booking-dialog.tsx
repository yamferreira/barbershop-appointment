"use client"

import { useState, useTransition } from "react"
import { toast } from "sonner"
import { rescheduleBooking } from "@/app/admin/agendamentos/actions"
import type { CollidingTimeBlock } from "@/app/_lib/time-blocks"
import { formatInBarbershopTz } from "@/app/_lib/timezone"
import { Button } from "./button"
import { Input } from "./input"
import { Label } from "./label"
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

/** "Esse horário cai no bloqueio Almoço (12:00–13:00)." */
const describeTimeBlocks = (blocks: CollidingTimeBlock[]) => {
  const names = blocks.map(
    (block) => `${block.name} (${block.start}–${block.end})`,
  )
  return names.length === 1
    ? `Esse horário cai no bloqueio ${names[0]}.`
    : `Esse horário cai nos bloqueios ${names.join(" e ")}.`
}

interface RescheduleBookingDialogProps {
  bookingId: string
  currentDate: Date
}

const RescheduleBookingDialog = ({
  bookingId,
  currentDate,
}: RescheduleBookingDialogProps) => {
  const [isDialogOpen, setIsDialogOpen] = useState(false)
  const [isPending, startTransition] = useTransition()
  // Data e hora de parede em São Paulo, iguais no servidor (que renderiza o
  // HTML inicial) e no navegador, seja qual for o fuso de cada um.
  const [date, setDate] = useState(
    formatInBarbershopTz(currentDate, "yyyy-MM-dd"),
  )
  const [time, setTime] = useState(formatInBarbershopTz(currentDate, "HH:mm"))
  const [error, setError] = useState<string | null>(null)
  // Bloqueios de horário no caminho do horário escolhido: enquanto houver,
  // o diálogo pergunta se reagenda mesmo assim. Nada foi gravado ainda.
  const [pendingBlocks, setPendingBlocks] = useState<
    CollidingTimeBlock[] | null
  >(null)

  const handleReschedule = (confirmed?: boolean) => {
    setError(null)
    startTransition(async () => {
      // O dia vai como texto: o servidor monta o instante em São Paulo.
      const result = await rescheduleBooking(bookingId, date, time, confirmed)

      if (!result.success) {
        if (result.needsConfirmation) {
          setPendingBlocks(result.timeBlocks)
          return
        }
        setPendingBlocks(null)
        setError(result.message)
        toast.error(result.message)
        return
      }

      setPendingBlocks(null)
      toast.success("Agendamento reagendado com sucesso!")
      setIsDialogOpen(false)
    })
  }

  // Trocar a data ou o horário invalida a pergunta: o aviso era daquele
  // horário.
  const changeDate = (value: string) => {
    setDate(value)
    setPendingBlocks(null)
  }
  const changeTime = (value: string) => {
    setTime(value)
    setPendingBlocks(null)
  }

  return (
    <Dialog
      open={isDialogOpen}
      onOpenChange={(open) => {
        setIsDialogOpen(open)
        if (open) {
          setDate(formatInBarbershopTz(currentDate, "yyyy-MM-dd"))
          setTime(formatInBarbershopTz(currentDate, "HH:mm"))
          setError(null)
          setPendingBlocks(null)
        }
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm" variant="outline">
          Reagendar
        </Button>
      </DialogTrigger>

      <DialogContent className="w-[90%] rounded-lg">
        <DialogHeader>
          <DialogTitle>Reagendar</DialogTitle>
          <DialogDescription>
            Escolha a nova data e horário para esse agendamento.
          </DialogDescription>
        </DialogHeader>

        {/* Uma coluna até 419 px: data e hora nativas não cabem lado a lado. */}
        <div className="grid grid-cols-1 items-end gap-3 min-[420px]:grid-cols-2">
          <div className="min-w-0 space-y-1">
            <Label htmlFor="reschedule-date">Data</Label>
            <Input
              id="reschedule-date"
              type="date"
              value={date}
              onChange={(event) => changeDate(event.target.value)}
            />
          </div>
          <div className="min-w-0 space-y-1">
            <Label htmlFor="reschedule-time">Horário</Label>
            <Input
              id="reschedule-time"
              type="time"
              // Múltiplos de 5 minutos, a mesma regra que o servidor confere.
              step={300}
              value={time}
              onChange={(event) => changeTime(event.target.value)}
            />
          </div>
        </div>

        {error && <p className="text-destructive text-sm">{error}</p>}

        {pendingBlocks ? (
          <>
            <p
              role="alert"
              className="rounded-lg border border-[var(--brand-gold-line)] bg-[var(--brand-gold)]/10 p-3 text-sm"
            >
              {describeTimeBlocks(pendingBlocks)} Reagendar mesmo assim?
            </p>
            <DialogFooter className="grid grid-cols-2 gap-3">
              <Button
                variant="secondary"
                className="w-full"
                disabled={isPending}
                onClick={() => setPendingBlocks(null)}
              >
                Voltar
              </Button>
              <Button
                className="w-full"
                onClick={() => handleReschedule(true)}
                disabled={isPending}
              >
                {isPending ? "Salvando..." : "Reagendar mesmo assim"}
              </Button>
            </DialogFooter>
          </>
        ) : (
          <DialogFooter className="grid grid-cols-2 gap-3">
            <DialogClose asChild>
              <Button
                variant="secondary"
                className="w-full"
                disabled={isPending}
              >
                Voltar
              </Button>
            </DialogClose>
            <Button
              className="w-full"
              onClick={() => handleReschedule()}
              disabled={isPending || !date || !time}
            >
              {isPending ? "Salvando..." : "Confirmar"}
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  )
}

export default RescheduleBookingDialog
