"use client"

import { useId, useState, useTransition } from "react"
import { toast } from "sonner"
import {
  type OutOfHoursBooking,
  saveSchedule,
} from "@/app/admin/horarios/actions"
import {
  type DayHours,
  HOURS_GRANULARITY,
  MIN_NOTICE_OPTIONS,
  type MinNotice,
  MINUTES_PER_DAY,
  minutesToTime,
  type OfferSettings,
  type PublicSchedule,
  SLOT_STEPS,
  type SlotStep,
} from "@/app/_lib/schedule-engine"
import { cn } from "@/app/_lib/utils"
import BookingPhone from "./booking-phone"
import { Button } from "./button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./dialog"

/** Segunda primeiro, como a barbearia pensa a semana. */
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0] as const

const WEEKDAY_NAMES = [
  "Domingo",
  "Segunda",
  "Terça",
  "Quarta",
  "Quinta",
  "Sexta",
  "Sábado",
]

const NOTICE_LABELS: Record<MinNotice, string> = {
  0: "Nenhuma",
  30: "30 min",
  60: "1 hora",
  120: "2 horas",
}

/** 00:00 a 23:45 para abrir; 00:15 a 24:00 para fechar. */
const quarterHours = (from: number, to: number) => {
  const options: number[] = []
  for (let minute = from; minute <= to; minute += HOURS_GRANULARITY) {
    options.push(minute)
  }
  return options
}
const OPEN_OPTIONS = quarterHours(0, MINUTES_PER_DAY - HOURS_GRANULARITY)
const CLOSE_OPTIONS = quarterHours(HOURS_GRANULARITY, MINUTES_PER_DAY)

const selectClassName =
  "border-input bg-background h-9 w-full rounded-md border px-2 text-sm tabular-nums disabled:opacity-50"

interface SwitchProps {
  checked: boolean
  onChange: (checked: boolean) => void
  labelledBy: string
  disabled?: boolean
}

/** Interruptor simples, sem dependência nova: um botão com `role="switch"`. */
const Switch = ({ checked, onChange, labelledBy, disabled }: SwitchProps) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-labelledby={labelledBy}
    disabled={disabled}
    onClick={() => onChange(!checked)}
    className={cn(
      "relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus-visible:ring-2 focus-visible:ring-[var(--brand-gold)] focus-visible:outline-none disabled:opacity-50",
      checked ? "bg-brand" : "bg-muted-foreground/30",
    )}
  >
    <span
      className={cn(
        "inline-block h-5 w-5 rounded-full bg-[var(--brand-cream)] shadow transition-transform",
        checked ? "translate-x-[22px]" : "translate-x-0.5",
      )}
    />
  </button>
)

interface SegmentedProps<T extends number> {
  label: string
  options: readonly T[]
  value: T
  onChange: (value: T) => void
  format: (value: T) => string
  disabled?: boolean
}

const Segmented = <T extends number>({
  label,
  options,
  value,
  onChange,
  format,
  disabled,
}: SegmentedProps<T>) => (
  <div
    role="radiogroup"
    aria-label={label}
    className="bg-secondary grid gap-1 rounded-lg p-1"
    style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
  >
    {options.map((option) => {
      const selected = option === value
      return (
        <button
          key={option}
          type="button"
          role="radio"
          aria-checked={selected}
          disabled={disabled}
          onClick={() => onChange(option)}
          className={cn(
            "rounded-md px-1 py-1.5 text-sm font-medium whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-[var(--brand-gold)] focus-visible:outline-none",
            selected
              ? "bg-brand text-brand-foreground shadow-sm"
              : "text-foreground/70 hover:text-foreground",
          )}
        >
          {format(option)}
        </button>
      )
    })}
  </div>
)

interface BusinessHoursFormProps {
  initial: PublicSchedule
}

const BusinessHoursForm = ({ initial }: BusinessHoursFormProps) => {
  const idPrefix = useId()
  const [isPending, startTransition] = useTransition()
  const [week, setWeek] = useState<DayHours[]>(initial.weeklyHours)
  const [settings, setSettings] = useState<OfferSettings>(initial.settings)
  const [conflicts, setConflicts] = useState<OutOfHoursBooking[] | null>(null)

  const updateDay = (weekday: number, patch: Partial<DayHours>) =>
    setWeek((days) =>
      days.map((day) => (day.weekday === weekday ? { ...day, ...patch } : day)),
    )

  // O servidor confere a mesma regra; aqui só para avisar na hora e travar o
  // Salvar. Dia fechado também guarda o horário, então vale para todos.
  const invalidDays = week.filter((day) => day.openMinute >= day.closeMinute)
  const hasInvalidDay = invalidDays.length > 0

  const handleSave = (confirmed?: boolean) => {
    startTransition(async () => {
      const result = await saveSchedule(
        { weeklyHours: week, settings },
        confirmed,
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
      toast.success("Horário salvo!")
    })
  }

  return (
    <div className="space-y-6">
      <section className="space-y-3">
        <h2 className="text-xs font-bold text-[var(--brand-gold)] uppercase">
          Dias e horários
        </h2>
        <ul className="space-y-2">
          {WEEK_ORDER.map((weekday) => {
            const day = week.find((item) => item.weekday === weekday)
            if (!day) return null
            const nameId = `${idPrefix}-day-${weekday}`
            const invalid = day.openMinute >= day.closeMinute
            return (
              <li
                key={weekday}
                className="bg-card space-y-3 rounded-lg border p-3"
              >
                <div className="flex items-center justify-between gap-3">
                  <p id={nameId} className="text-sm font-semibold">
                    {WEEKDAY_NAMES[weekday]}
                  </p>
                  <div className="flex items-center gap-2">
                    <span className="text-muted-foreground text-xs">
                      {day.isOpen ? "Aberto" : "Fechado"}
                    </span>
                    <Switch
                      checked={day.isOpen}
                      onChange={(isOpen) => updateDay(weekday, { isOpen })}
                      labelledBy={nameId}
                      disabled={isPending}
                    />
                  </div>
                </div>

                {day.isOpen && (
                  <div className="grid grid-cols-2 gap-3">
                    <label className="space-y-1">
                      <span className="text-muted-foreground text-xs">
                        Abre
                      </span>
                      <select
                        value={day.openMinute}
                        disabled={isPending}
                        aria-invalid={invalid || undefined}
                        onChange={(event) =>
                          updateDay(weekday, {
                            openMinute: Number(event.target.value),
                          })
                        }
                        className={selectClassName}
                      >
                        {OPEN_OPTIONS.map((minute) => (
                          <option key={minute} value={minute}>
                            {minutesToTime(minute)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="space-y-1">
                      <span className="text-muted-foreground text-xs">
                        Fecha
                      </span>
                      <select
                        value={day.closeMinute}
                        disabled={isPending}
                        aria-invalid={invalid || undefined}
                        onChange={(event) =>
                          updateDay(weekday, {
                            closeMinute: Number(event.target.value),
                          })
                        }
                        className={selectClassName}
                      >
                        {CLOSE_OPTIONS.map((minute) => (
                          <option key={minute} value={minute}>
                            {minutesToTime(minute)}
                          </option>
                        ))}
                      </select>
                    </label>
                    {invalid && (
                      <p className="text-destructive col-span-2 text-xs">
                        O fechamento precisa ser depois da abertura.
                      </p>
                    )}
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      </section>

      <section className="space-y-3">
        <h2 className="text-xs font-bold text-[var(--brand-gold)] uppercase">
          Horários oferecidos ao cliente
        </h2>

        <div className="space-y-2">
          <p className="text-sm font-semibold">Intervalo entre horários</p>
          <Segmented<SlotStep>
            label="Intervalo entre horários"
            options={SLOT_STEPS}
            value={settings.slotStepMinutes}
            onChange={(slotStepMinutes) =>
              setSettings((current) => ({ ...current, slotStepMinutes }))
            }
            format={(step) => `${step} min`}
            disabled={isPending}
          />
        </div>

        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1">
            <p id={`${idPrefix}-grouping`} className="text-sm font-semibold">
              Agrupar horários
            </p>
            <p className="text-muted-foreground text-xs">
              Esconde horários que deixariam um intervalo curto demais para
              qualquer serviço, e oferece o horário logo após cada agendamento.
            </p>
          </div>
          <Switch
            checked={settings.smartGrouping}
            onChange={(smartGrouping) =>
              setSettings((current) => ({ ...current, smartGrouping }))
            }
            labelledBy={`${idPrefix}-grouping`}
            disabled={isPending}
          />
        </div>

        <div className="space-y-2">
          <div className="space-y-1">
            <p className="text-sm font-semibold">Antecedência mínima</p>
            <p className="text-muted-foreground text-xs">
              Para agendamentos no mesmo dia.
            </p>
          </div>
          <Segmented<MinNotice>
            label="Antecedência mínima"
            options={MIN_NOTICE_OPTIONS}
            value={settings.minNoticeMinutes}
            onChange={(minNoticeMinutes) =>
              setSettings((current) => ({ ...current, minNoticeMinutes }))
            }
            format={(notice) => NOTICE_LABELS[notice]}
            disabled={isPending}
          />
        </div>
      </section>

      <Button
        className="w-full"
        onClick={() => handleSave()}
        disabled={isPending || hasInvalidDay}
      >
        {isPending ? "Salvando..." : "Salvar"}
      </Button>

      <Dialog
        open={conflicts !== null}
        onOpenChange={(open) => {
          if (!open) setConflicts(null)
        }}
      >
        <DialogContent className="max-h-[85dvh] w-[90%] overflow-y-auto overscroll-contain rounded-lg">
          <DialogHeader>
            <DialogTitle>Agendamentos fora do novo horário</DialogTitle>
            <DialogDescription>
              {`${conflicts?.length ?? 0} agendamento(s) confirmado(s) ficam fora do horário novo. Salvar mesmo assim?`}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-2">
            {conflicts?.map((booking) => (
              <div
                key={booking.id}
                className="bg-card flex items-center justify-between gap-3 rounded-lg border p-3"
              >
                <div className="min-w-0">
                  <p className="text-sm font-semibold">{booking.clientName}</p>
                  <p className="text-muted-foreground text-sm">
                    {booking.serviceNames} · {booking.barberName}
                  </p>
                  <BookingPhone phone={booking.phone} className="mt-1" />
                </div>
                <div className="shrink-0 text-right">
                  <p className="text-muted-foreground text-xs capitalize">
                    {booking.dayLabel}
                  </p>
                  <p className="text-sm font-semibold">{booking.time}</p>
                </div>
              </div>
            ))}
          </div>

          <p className="text-muted-foreground text-sm">
            Os agendamentos não serão cancelados e continuam valendo. Avise os
            clientes por fora do sistema.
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
              onClick={() => handleSave(true)}
              disabled={isPending}
            >
              {isPending ? "Salvando..." : "Salvar mesmo assim"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

export default BusinessHoursForm
