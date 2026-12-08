"use client"

import { useState, useTransition } from "react"
import { format } from "date-fns"
import { ptBR } from "date-fns/locale"
import { toast } from "sonner"
import {
  blockDate,
  type ConflictingBooking,
} from "@/app/admin/bloqueios/actions"
import { calendarDayKey, getBarbershopTodayKey } from "@/app/_lib/timezone"
import BookingCalendar from "./booking-calendar"
import BookingPhone from "./booking-phone"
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
} from "./dialog"

interface BlockDateFormProps {
  barbers: { id: string; name: string }[]
}

/** Valor do seletor para "barbearia inteira" (`barberId` nulo no servidor). */
const WHOLE_SHOP = "all"

const BlockDateForm = ({ barbers }: BlockDateFormProps) => {
  const [isPending, startTransition] = useTransition()
  const [selectedDay, setSelectedDay] = useState<Date | undefined>(undefined)
  const [reason, setReason] = useState("")
  const [scope, setScope] = useState(WHOLE_SHOP)
  const [conflicts, setConflicts] = useState<ConflictingBooking[] | null>(null)

  // `barbers` são só os ativos. Com um só, bloquear "a barbearia" e bloquear
  // "o barbeiro" dá no mesmo para o cliente, então o seletor some e o bloqueio
  // é sempre da barbearia inteira (o mesmo que feriados e sincronização usam).
  const showScope = barbers.length > 1
  const scopeBarberId = showScope && scope !== WHOLE_SHOP ? scope : null

  const resetForm = () => {
    setSelectedDay(undefined)
    setReason("")
  }

  const handleBlock = (confirmed?: boolean) => {
    if (!selectedDay) return

    startTransition(async () => {
      const result = await blockDate(
        calendarDayKey(selectedDay),
        reason,
        confirmed,
        scopeBarberId,
      )

      if (!result.success) {
        if (result.needsConfirmation) {
          setConflicts(result.bookings)
          return
        }
        toast.error(result.message)
        return
      }

      setConflicts(null)
      resetForm()
      toast.success("Dia bloqueado com sucesso!")
    })
  }

  return (
    <div className="space-y-4">
      {/*
        O mesmo calendário da home: dias de tamanho fixo, que cabem em 360 px
        e não crescem com a largura da tela. O Calendar do shadcn que ficava
        aqui tinha dias quadrados com a largura da coluna: no desktop o mês
        passava de 1000 px de altura, e no Safari a última semana saía do
        cartão por cima do formulário.
      */}
      <BookingCalendar
        selected={selectedDay}
        onSelect={setSelectedDay}
        disabled={(day) => calendarDayKey(day) < getBarbershopTodayKey()}
      />

      {showScope && (
        <div className="space-y-1">
          <Label htmlFor="block-scope">Quem não atende</Label>
          <select
            id="block-scope"
            value={scope}
            onChange={(event) => setScope(event.target.value)}
            className="border-input bg-background h-11 w-full rounded-md border px-3 text-sm"
          >
            <option value={WHOLE_SHOP}>Barbearia inteira</option>
            {barbers.map((barber) => (
              <option key={barber.id} value={barber.id}>
                {barber.name}
              </option>
            ))}
          </select>
        </div>
      )}

      <div className="space-y-1">
        <Label htmlFor="block-reason">Motivo (opcional)</Label>
        <Input
          id="block-reason"
          placeholder="Ex.: Feriado, Compromisso pessoal"
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
      </div>

      <Button
        className="w-full"
        onClick={() => handleBlock()}
        disabled={isPending || !selectedDay}
      >
        {isPending ? "Bloqueando..." : "Bloquear dia"}
      </Button>

      <Dialog
        open={conflicts !== null}
        onOpenChange={(open) => {
          if (!open) setConflicts(null)
        }}
      >
        <DialogContent className="w-[90%] rounded-lg">
          <DialogHeader>
            <DialogTitle>Agendamentos nesse dia</DialogTitle>
            <DialogDescription>
              {selectedDay &&
                `Existem ${conflicts?.length} agendamento(s) confirmado(s) em ${format(
                  selectedDay,
                  "dd 'de' MMMM",
                  { locale: ptBR },
                )}. Bloquear mesmo assim?`}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-2">
            {conflicts?.map((booking) => (
              <div
                key={booking.id}
                className="bg-card flex items-center justify-between gap-3 rounded-lg border p-3"
              >
                <div>
                  <p className="text-sm font-semibold">{booking.clientName}</p>
                  <p className="text-muted-foreground text-sm">
                    {booking.serviceNames} · {booking.barberName}
                  </p>
                  {/* Quem bloqueia o dia avisa os clientes por fora: o
                      telefone tem que estar à mão aqui. */}
                  <BookingPhone phone={booking.phone} className="mt-1" />
                </div>
                <p className="text-sm font-semibold">{booking.time}</p>
              </div>
            ))}
          </div>

          <p className="text-muted-foreground text-sm">
            Os agendamentos não serão cancelados. Avise os clientes por fora do
            sistema.
          </p>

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
              onClick={() => handleBlock(true)}
              disabled={isPending}
            >
              {isPending ? "Bloqueando..." : "Bloquear mesmo assim"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

export default BlockDateForm
