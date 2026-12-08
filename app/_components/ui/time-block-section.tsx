"use client"

import { useId, useRef, useState, useTransition } from "react"
import { toast } from "sonner"
import {
  deleteTimeBlock,
  saveTimeBlock,
  type TimeBlockConflict,
  type TimeBlockInput,
} from "@/app/admin/bloqueios/actions"
import { minutesToTime, timeToMinutes } from "@/app/_lib/schedule-engine"
import {
  DEFAULT_TIME_BLOCK_NAME,
  formatWeekdays,
  WEEK_ORDER,
} from "@/app/_lib/time-blocks"
import { getBarbershopTodayKey } from "@/app/_lib/timezone"
import { cn } from "@/app/_lib/utils"
import BookingPhone from "./booking-phone"
import { Badge } from "./badge"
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
import { Input } from "./input"
import { Label } from "./label"
import Switch from "./switch"

/** Bloqueio como a página do admin entrega: dias já em "yyyy-MM-dd". */
export interface AdminTimeBlock {
  id: string
  name: string
  startMinute: number
  endMinute: number
  date: string | null
  weekdays: number[]
  validFrom: string | null
  validUntil: string | null
  active: boolean
  barberId: string | null
  barberName: string | null
}

interface TimeBlockSectionProps {
  timeBlocks: AdminTimeBlock[]
  /** Só os ativos, para o seletor. */
  barbers: { id: string; name: string }[]
}

type Kind = TimeBlockInput["kind"]

interface FormState {
  id?: string
  name: string
  start: string
  end: string
  kind: Kind
  date: string
  weekdays: number[]
  validFrom: string
  validUntil: string
  active: boolean
  scope: string
}

/** Valor do seletor para "barbearia inteira" (`barberId` nulo no servidor). */
const WHOLE_SHOP = "all"

const MON_TO_SAT = [1, 2, 3, 4, 5, 6]

const WEEKDAY_CHIP = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"]

const emptyForm = (): FormState => ({
  name: DEFAULT_TIME_BLOCK_NAME,
  start: "12:00",
  end: "13:00",
  kind: "weekly",
  date: "",
  weekdays: MON_TO_SAT,
  validFrom: "",
  validUntil: "",
  active: true,
  scope: WHOLE_SHOP,
})

const formFromBlock = (block: AdminTimeBlock): FormState => ({
  id: block.id,
  name: block.name,
  start: minutesToTime(block.startMinute),
  end: minutesToTime(block.endMinute),
  kind: block.date ? "single" : "weekly",
  date: block.date ?? "",
  weekdays: block.date ? MON_TO_SAT : block.weekdays,
  validFrom: block.validFrom ?? "",
  validUntil: block.validUntil ?? "",
  active: block.active,
  scope: block.barberId ?? WHOLE_SHOP,
})

/** "2026-12-24" -> "24/12/2026". */
const formatDayKey = (dayKey: string) => dayKey.split("-").reverse().join("/")

const describeDays = (block: AdminTimeBlock) => {
  if (block.date) return `Só em ${formatDayKey(block.date)}`
  const days = formatWeekdays(block.weekdays)
  return days.charAt(0).toUpperCase() + days.slice(1)
}

const describeValidity = (block: AdminTimeBlock) => {
  if (block.date) return null
  if (block.validFrom && block.validUntil) {
    return `De ${formatDayKey(block.validFrom)} a ${formatDayKey(block.validUntil)}`
  }
  if (block.validFrom) return `A partir de ${formatDayKey(block.validFrom)}`
  if (block.validUntil) return `Até ${formatDayKey(block.validUntil)}`
  return "Toda semana, sem data final"
}

/** Já terminou: avulso de dia passado ou repetido depois da data final. */
const isPast = (block: AdminTimeBlock, todayKey: string) =>
  block.date ? block.date < todayKey : (block.validUntil ?? "9") < todayKey

/** Erros que travam o Salvar, conferidos de novo no servidor. */
const validateForm = (form: FormState) => {
  const start = timeToMinutes(form.start)
  const end = timeToMinutes(form.end)
  if (start === null || end === null) return "Preencha o início e o fim."
  if (start % 5 !== 0 || end % 5 !== 0) {
    return "Use horários em múltiplos de 5 minutos."
  }
  if (end <= start) return "O fim precisa ser depois do início."
  if (form.kind === "single" && !form.date) return "Escolha o dia."
  if (form.kind === "weekly") {
    if (form.weekdays.length === 0) return "Escolha pelo menos um dia."
    if (form.validFrom && form.validUntil && form.validFrom > form.validUntil) {
      return "A data inicial precisa ser antes da data final."
    }
  }
  return null
}

const selectClassName =
  "border-input bg-background h-11 w-full rounded-md border px-3 text-sm"

/**
 * Dois campos nativos de data ou hora lado a lado. Até 419 px de largura de
 * tela, uma coluna: o campo nativo tem largura mínima própria e, em duas
 * colunas estreitas, cortava o ícone ou invadia o vizinho. `items-end` alinha
 * os campos pela base quando um rótulo quebra linha e o outro não.
 */
const fieldPairClassName =
  "grid grid-cols-1 items-end gap-3 min-[420px]:grid-cols-2"

const TimeBlockSection = ({ timeBlocks, barbers }: TimeBlockSectionProps) => {
  const idPrefix = useId()
  const formRef = useRef<HTMLDivElement>(null)
  const [isPending, startTransition] = useTransition()
  const [form, setForm] = useState<FormState>(emptyForm)
  const [conflicts, setConflicts] = useState<TimeBlockConflict[] | null>(null)
  const [toDelete, setToDelete] = useState<AdminTimeBlock | null>(null)

  const showScope = barbers.length > 1
  const isEditing = form.id !== undefined
  const formError = validateForm(form)
  const todayKey = getBarbershopTodayKey()

  const update = (patch: Partial<FormState>) =>
    setForm((current) => ({ ...current, ...patch }))

  const toggleWeekday = (day: number) =>
    update({
      weekdays: form.weekdays.includes(day)
        ? form.weekdays.filter((d) => d !== day)
        : [...form.weekdays, day],
    })

  const startEditing = (block: AdminTimeBlock) => {
    setForm(formFromBlock(block))
    formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })
  }

  const handleSave = (confirmed?: boolean) => {
    if (formError) return
    const input: TimeBlockInput = {
      ...(form.id && { id: form.id }),
      name: form.name,
      startMinute: timeToMinutes(form.start) ?? -1,
      endMinute: timeToMinutes(form.end) ?? -1,
      kind: form.kind,
      date: form.kind === "single" ? form.date : null,
      weekdays: form.kind === "weekly" ? form.weekdays : [],
      validFrom:
        form.kind === "weekly" && form.validFrom ? form.validFrom : null,
      validUntil:
        form.kind === "weekly" && form.validUntil ? form.validUntil : null,
      active: form.active,
      barberId: showScope && form.scope !== WHOLE_SHOP ? form.scope : null,
    }

    startTransition(async () => {
      const result = await saveTimeBlock(input, confirmed)

      if (!result.success) {
        if (result.needsConfirmation) {
          setConflicts(result.bookings)
          return
        }
        toast.error(result.message)
        return
      }

      setConflicts(null)
      setForm(emptyForm())
      toast.success(isEditing ? "Bloqueio atualizado!" : "Bloqueio criado!")
    })
  }

  const handleDelete = () => {
    if (!toDelete) return
    const id = toDelete.id
    startTransition(async () => {
      const result = await deleteTimeBlock(id)
      setToDelete(null)
      if (!result.success) {
        toast.error(result.message)
        return
      }
      if (form.id === id) setForm(emptyForm())
      toast.success("Bloqueio excluído!")
    })
  }

  return (
    <section className="space-y-4">
      <div className="space-y-1">
        <h2 className="text-xs font-bold text-[var(--brand-gold)] uppercase">
          Bloqueio de horário
        </h2>
        <p className="text-muted-foreground text-sm">
          Uma faixa do dia sem atendimento, como o almoço. O cliente não vê
          nenhum horário que se sobreponha a ela, e o nome fica só aqui.
        </p>
      </div>

      {timeBlocks.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          Nenhum bloqueio de horário.
        </p>
      ) : (
        <ul className="space-y-2">
          {timeBlocks.map((block) => {
            const validity = describeValidity(block)
            const past = isPast(block, todayKey)
            return (
              <li
                key={block.id}
                className={cn(
                  "bg-card space-y-2 rounded-lg border p-3",
                  (!block.active || past) && "opacity-70",
                )}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 space-y-0.5">
                    <p className="text-sm font-semibold break-words">
                      {block.name}{" "}
                      <span className="font-normal tabular-nums">
                        {minutesToTime(block.startMinute)}–
                        {minutesToTime(block.endMinute)}
                      </span>
                    </p>
                    <p className="text-muted-foreground text-sm">
                      {describeDays(block)}
                    </p>
                    {validity && (
                      <p className="text-muted-foreground text-xs">
                        {validity}
                      </p>
                    )}
                    {showScope && (
                      <p className="text-muted-foreground text-xs">
                        {block.barberName
                          ? `Só ${block.barberName}`
                          : "Barbearia inteira"}
                      </p>
                    )}
                  </div>
                  <Badge
                    variant="outline"
                    className={cn(
                      "shrink-0",
                      block.active && !past
                        ? "border-emerald-300/40 bg-emerald-300/10 text-emerald-200"
                        : "text-muted-foreground",
                    )}
                  >
                    {!block.active ? "Inativo" : past ? "Encerrado" : "Ativo"}
                  </Badge>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={isPending}
                    onClick={() => startEditing(block)}
                  >
                    Editar
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={isPending}
                    onClick={() => setToDelete(block)}
                  >
                    Excluir
                  </Button>
                </div>
              </li>
            )
          })}
        </ul>
      )}

      {/* scroll-mt: "Editar" rola até aqui, abaixo da navegação fixa. */}
      <div
        ref={formRef}
        className="bg-card scroll-mt-28 space-y-4 rounded-lg border p-4"
      >
        <h3 className="text-sm font-semibold">
          {isEditing ? "Editar bloqueio" : "Novo bloqueio"}
        </h3>

        <div className="space-y-1">
          <Label htmlFor={`${idPrefix}-name`}>Nome</Label>
          <Input
            id={`${idPrefix}-name`}
            value={form.name}
            maxLength={80}
            placeholder={DEFAULT_TIME_BLOCK_NAME}
            onChange={(event) => update({ name: event.target.value })}
          />
        </div>

        <div className={fieldPairClassName}>
          <div className="min-w-0 space-y-1">
            <Label htmlFor={`${idPrefix}-start`}>Início</Label>
            <Input
              id={`${idPrefix}-start`}
              type="time"
              step={300}
              value={form.start}
              onChange={(event) => update({ start: event.target.value })}
            />
          </div>
          <div className="min-w-0 space-y-1">
            <Label htmlFor={`${idPrefix}-end`}>Fim</Label>
            <Input
              id={`${idPrefix}-end`}
              type="time"
              step={300}
              value={form.end}
              onChange={(event) => update({ end: event.target.value })}
            />
          </div>
        </div>

        <div
          role="radiogroup"
          aria-label="Quando vale"
          className="bg-secondary grid grid-cols-2 gap-1 rounded-lg p-1"
        >
          {(
            [
              ["weekly", "Repetir"],
              ["single", "Só um dia"],
            ] as const
          ).map(([kind, label]) => (
            <button
              key={kind}
              type="button"
              role="radio"
              aria-checked={form.kind === kind}
              onClick={() => update({ kind })}
              className={cn(
                "rounded-md px-2 py-1.5 text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:ring-[var(--brand-gold)] focus-visible:outline-none",
                form.kind === kind
                  ? "bg-brand text-brand-foreground shadow-sm"
                  : "text-foreground/70 hover:text-foreground",
              )}
            >
              {label}
            </button>
          ))}
        </div>

        {form.kind === "single" ? (
          <div className="space-y-1">
            <Label htmlFor={`${idPrefix}-date`}>Dia</Label>
            <Input
              id={`${idPrefix}-date`}
              type="date"
              min={isEditing ? undefined : todayKey}
              value={form.date}
              onChange={(event) => update({ date: event.target.value })}
            />
          </div>
        ) : (
          <>
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-3">
                <p className="text-sm font-medium">Dias da semana</p>
                <button
                  type="button"
                  onClick={() => update({ weekdays: MON_TO_SAT })}
                  className="text-xs font-medium text-[var(--brand-gold)] underline-offset-2 hover:underline"
                >
                  Seg a sáb
                </button>
              </div>
              <div className="grid grid-cols-7 gap-1">
                {WEEK_ORDER.map((day) => {
                  const selected = form.weekdays.includes(day)
                  return (
                    <button
                      key={day}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => toggleWeekday(day)}
                      className={cn(
                        "rounded-full border py-1.5 text-xs font-medium transition-colors focus-visible:ring-2 focus-visible:ring-[var(--brand-gold)] focus-visible:outline-none",
                        selected
                          ? "bg-brand text-brand-foreground border-[var(--brand-gold)]"
                          : "text-foreground/70 hover:text-foreground border-[var(--brand-gold-border)]",
                      )}
                    >
                      {WEEKDAY_CHIP[day]}
                    </button>
                  )
                })}
              </div>
            </div>

            <div className={fieldPairClassName}>
              <div className="min-w-0 space-y-1">
                <Label
                  htmlFor={`${idPrefix}-from`}
                  className="flex-wrap gap-x-1 gap-y-0.5 leading-tight"
                >
                  Data inicial{" "}
                  <span className="text-muted-foreground font-normal">
                    (opcional)
                  </span>
                </Label>
                <Input
                  id={`${idPrefix}-from`}
                  type="date"
                  value={form.validFrom}
                  onChange={(event) =>
                    update({ validFrom: event.target.value })
                  }
                />
              </div>
              <div className="min-w-0 space-y-1">
                <Label
                  htmlFor={`${idPrefix}-until`}
                  className="flex-wrap gap-x-1 gap-y-0.5 leading-tight"
                >
                  Data final{" "}
                  <span className="text-muted-foreground font-normal">
                    (opcional)
                  </span>
                </Label>
                <Input
                  id={`${idPrefix}-until`}
                  type="date"
                  value={form.validUntil}
                  onChange={(event) =>
                    update({ validUntil: event.target.value })
                  }
                />
              </div>
            </div>
          </>
        )}

        {showScope && (
          <div className="space-y-1">
            <Label htmlFor={`${idPrefix}-scope`}>Vale para</Label>
            <select
              id={`${idPrefix}-scope`}
              value={form.scope}
              onChange={(event) => update({ scope: event.target.value })}
              className={selectClassName}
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

        <div className="flex items-center justify-between gap-3">
          <p id={`${idPrefix}-active`} className="text-sm font-medium">
            Ativo
          </p>
          <Switch
            checked={form.active}
            onChange={(active) => update({ active })}
            labelledBy={`${idPrefix}-active`}
          />
        </div>

        {formError && (
          <p className="text-destructive text-xs" role="alert">
            {formError}
          </p>
        )}

        <div className={cn("grid gap-3", isEditing && "grid-cols-2")}>
          {isEditing && (
            <Button
              variant="secondary"
              className="w-full"
              disabled={isPending}
              onClick={() => setForm(emptyForm())}
            >
              Cancelar
            </Button>
          )}
          <Button
            className="w-full"
            disabled={isPending || formError !== null}
            onClick={() => handleSave()}
          >
            {isPending
              ? "Salvando..."
              : isEditing
                ? "Salvar alterações"
                : "Criar bloqueio"}
          </Button>
        </div>
      </div>

      <Dialog
        open={conflicts !== null}
        onOpenChange={(open) => {
          if (!open) setConflicts(null)
        }}
      >
        <DialogContent className="max-h-[85dvh] w-[90%] overflow-y-auto overscroll-contain rounded-lg">
          <DialogHeader>
            <DialogTitle>Agendamentos no horário</DialogTitle>
            <DialogDescription>
              {`Existem ${conflicts?.length} agendamento(s) confirmado(s) dentro desse bloqueio. Bloquear mesmo assim?`}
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
                  <p className="text-sm font-semibold tabular-nums">
                    {booking.time}
                  </p>
                </div>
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
              onClick={() => handleSave(true)}
              disabled={isPending}
            >
              {isPending ? "Salvando..." : "Bloquear mesmo assim"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={toDelete !== null}
        onOpenChange={(open) => {
          if (!open) setToDelete(null)
        }}
      >
        <DialogContent className="w-[90%] rounded-lg">
          <DialogHeader>
            <DialogTitle>Excluir bloqueio?</DialogTitle>
            <DialogDescription>
              {toDelete &&
                `${toDelete.name} (${minutesToTime(toDelete.startMinute)}–${minutesToTime(toDelete.endMinute)}) deixa de valer, e esses horários voltam a ser oferecidos aos clientes.`}
            </DialogDescription>
          </DialogHeader>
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
              variant="destructive"
              className="w-full"
              onClick={handleDelete}
              disabled={isPending}
            >
              {isPending ? "Excluindo..." : "Excluir"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  )
}

export default TimeBlockSection
