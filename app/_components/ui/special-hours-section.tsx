"use client"

import { AlertTriangleIcon } from "lucide-react"
import { useId, useRef, useState, useTransition } from "react"
import { toast } from "sonner"
import {
  deleteSpecialHours,
  type OutOfHoursBooking,
  saveSpecialHours,
  type SpecialHoursInput,
} from "@/app/admin/horarios/actions"
import {
  MINUTES_PER_DAY,
  minutesToTime,
  timeToMinutes,
} from "@/app/_lib/schedule-engine"
import {
  findOverridingBlockedDays,
  formatDayKeyBr,
  formatSpecialPeriod,
} from "@/app/_lib/special-hours"
import { getBarbershopTodayKey } from "@/app/_lib/timezone"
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
import { Input } from "./input"
import { Label } from "./label"

/** Horário especial como a página do admin entrega: dias em "yyyy-MM-dd". */
export interface AdminSpecialHours {
  id: string
  name: string
  startDate: string
  endDate: string
  closed: boolean
  openMinute: number | null
  closeMinute: number | null
  barberId: string | null
  barberName: string | null
}

/** Bloqueio de dia inteiro de hoje em diante, para o aviso de prioridade. */
export interface AdminBlockedDay {
  /** "yyyy-MM-dd" */
  date: string
  barberId: string | null
  barberName: string | null
}

interface SpecialHoursSectionProps {
  specialHours: AdminSpecialHours[]
  /** Só os ativos, para o seletor. */
  barbers: { id: string; name: string }[]
  blockedDays: AdminBlockedDay[]
}

type Kind = SpecialHoursInput["kind"]

interface FormState {
  id?: string
  name: string
  startDate: string
  endDate: string
  kind: Kind
  open: string
  close: string
  scope: string
}

/** Valor do seletor para "barbearia inteira" (`barberId` nulo no servidor). */
const WHOLE_SHOP = "all"

const emptyForm = (): FormState => ({
  name: "",
  startDate: "",
  endDate: "",
  kind: "open",
  open: "09:00",
  close: "20:00",
  scope: WHOLE_SHOP,
})

/**
 * O campo de hora vai até 23:59: no fechamento, "00:00" é a meia-noite do
 * fim do dia (1440), o único sentido que faz depois da abertura.
 */
const closeTimeToMinutes = (time: string) => {
  const minutes = timeToMinutes(time)
  return minutes === 0 ? MINUTES_PER_DAY : minutes
}

const closeMinutesToTime = (minutes: number) =>
  minutes === MINUTES_PER_DAY ? "00:00" : minutesToTime(minutes)

const formFromRule = (rule: AdminSpecialHours): FormState => ({
  id: rule.id,
  name: rule.name,
  startDate: rule.startDate,
  endDate: rule.endDate === rule.startDate ? "" : rule.endDate,
  kind: rule.closed ? "closed" : "open",
  open: rule.openMinute === null ? "09:00" : minutesToTime(rule.openMinute),
  close:
    rule.closeMinute === null ? "20:00" : closeMinutesToTime(rule.closeMinute),
  scope: rule.barberId ?? WHOLE_SHOP,
})

/** "09:00–22:00", "09:00–24:00" ou "Fechado". */
const describeHours = (
  rule: Pick<AdminSpecialHours, "closed" | "openMinute" | "closeMinute">,
) =>
  rule.closed || rule.openMinute === null || rule.closeMinute === null
    ? "Fechado"
    : `${minutesToTime(rule.openMinute)}–${minutesToTime(rule.closeMinute)}`

/** Erros que travam o Salvar, conferidos de novo no servidor. */
const validateForm = (form: FormState) => {
  if (!form.name.trim()) return "Dê um nome (ex.: Natal)."
  if (!form.startDate) return "Escolha a data inicial."
  if (form.endDate && form.endDate < form.startDate) {
    return "A data final precisa ser igual ou depois da inicial."
  }
  if (form.kind === "open") {
    const open = timeToMinutes(form.open)
    const close = closeTimeToMinutes(form.close)
    if (open === null || close === null) {
      return "Preencha a abertura e o fechamento."
    }
    if (open % 5 !== 0 || close % 5 !== 0) {
      return "Use horários em múltiplos de 5 minutos."
    }
    if (close <= open) return "O fechamento precisa ser depois da abertura."
  }
  return null
}

const describeBlockedDay = (day: AdminBlockedDay) =>
  `${formatDayKeyBr(day.date)} (${day.barberName ? `só ${day.barberName}` : "barbearia inteira"})`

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

/** Aviso não bloqueante, em âmbar: o dia bloqueado vence o especial. */
const BlockedDaysWarning = ({ days }: { days: AdminBlockedDay[] }) => (
  <p className="flex gap-2 text-xs text-amber-200">
    <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
    <span className="min-w-0 break-words">
      {days.length === 1
        ? "Dia bloqueado no período vale"
        : "Dias bloqueados no período valem"}{" "}
      no lugar deste horário: {days.map(describeBlockedDay).join(", ")}.
    </span>
  </p>
)

type PendingConfirmation =
  | { action: "save"; bookings: OutOfHoursBooking[] }
  | { action: "delete"; id: string; bookings: OutOfHoursBooking[] }

const SpecialHoursSection = ({
  specialHours,
  barbers,
  blockedDays,
}: SpecialHoursSectionProps) => {
  const idPrefix = useId()
  const formRef = useRef<HTMLDivElement>(null)
  const [isPending, startTransition] = useTransition()
  const [form, setForm] = useState<FormState>(emptyForm)
  const [pending, setPending] = useState<PendingConfirmation | null>(null)
  const [toDelete, setToDelete] = useState<AdminSpecialHours | null>(null)

  const showScope = barbers.length > 1
  const isEditing = form.id !== undefined
  const formError = validateForm(form)
  // O formulário novo, ainda intocado, não acusa erro: o Criar fica
  // desabilitado, sem "Dê um nome" antes de a pessoa digitar qualquer coisa.
  const isPristine = !isEditing && !form.name && !form.startDate
  const todayKey = getBarbershopTodayKey()

  const current = specialHours.filter((rule) => rule.endDate >= todayKey)
  const past = specialHours.filter((rule) => rule.endDate < todayKey)

  const formBarberId =
    showScope && form.scope !== WHOLE_SHOP ? form.scope : null
  const formOverridden = form.startDate
    ? findOverridingBlockedDays(
        {
          startDate: form.startDate,
          endDate:
            form.endDate && form.endDate >= form.startDate
              ? form.endDate
              : form.startDate,
          barberId: formBarberId,
        },
        blockedDays,
      )
    : []

  const update = (patch: Partial<FormState>) =>
    setForm((state) => ({ ...state, ...patch }))

  const startEditing = (rule: AdminSpecialHours) => {
    setForm(formFromRule(rule))
    formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })
  }

  const handleSave = (confirmed?: boolean) => {
    if (formError) return
    const isOpen = form.kind === "open"
    const input: SpecialHoursInput = {
      ...(form.id && { id: form.id }),
      name: form.name,
      startDate: form.startDate,
      endDate: form.endDate || null,
      kind: form.kind,
      openMinute: isOpen ? (timeToMinutes(form.open) ?? -1) : null,
      closeMinute: isOpen ? (closeTimeToMinutes(form.close) ?? -1) : null,
      barberId: formBarberId,
    }

    startTransition(async () => {
      const result = await saveSpecialHours(input, confirmed)
      if (!result.success) {
        if (result.needsConfirmation) {
          setPending({ action: "save", bookings: result.bookings })
          return
        }
        toast.error(result.message)
        return
      }
      setPending(null)
      setForm(emptyForm())
      toast.success(
        isEditing ? "Horário especial atualizado!" : "Horário especial criado!",
      )
    })
  }

  const handleDelete = (id: string, confirmed?: boolean) => {
    startTransition(async () => {
      const result = await deleteSpecialHours(id, confirmed)
      setToDelete(null)
      if (!result.success) {
        if (result.needsConfirmation) {
          setPending({ action: "delete", id, bookings: result.bookings })
          return
        }
        toast.error(result.message)
        return
      }
      setPending(null)
      if (form.id === id) setForm(emptyForm())
      toast.success("Horário especial excluído!")
    })
  }

  const renderRule = (rule: AdminSpecialHours) => {
    const overridden = findOverridingBlockedDays(rule, blockedDays)
    return (
      <li
        key={rule.id}
        className={cn(
          "bg-card min-w-0 space-y-2 rounded-lg border p-3",
          rule.endDate < todayKey && "opacity-70",
        )}
      >
        <div className="min-w-0 space-y-0.5">
          <p className="text-sm font-semibold break-words">{rule.name}</p>
          <p className="text-sm tabular-nums">
            {formatSpecialPeriod(rule)}
            {" · "}
            <span
              className={cn(
                rule.closed ? "text-red-300" : "text-emerald-200",
                "font-medium",
              )}
            >
              {describeHours(rule)}
            </span>
          </p>
          {showScope && (
            <p className="text-muted-foreground text-xs">
              {rule.barberName ? `Só ${rule.barberName}` : "Barbearia inteira"}
            </p>
          )}
        </div>
        {overridden.length > 0 && <BlockedDaysWarning days={overridden} />}
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            className="h-11"
            disabled={isPending}
            onClick={() => startEditing(rule)}
          >
            Editar
          </Button>
          <Button
            variant="outline"
            className="h-11"
            disabled={isPending}
            onClick={() => setToDelete(rule)}
          >
            Excluir
          </Button>
        </div>
      </li>
    )
  }

  return (
    <section
      className="min-w-0 space-y-4"
      aria-labelledby={`${idPrefix}-title`}
    >
      <div className="space-y-1">
        <h2
          id={`${idPrefix}-title`}
          className="text-xs font-bold text-[var(--brand-gold)] uppercase"
        >
          Horários especiais
        </h2>
        <p className="text-muted-foreground text-sm">
          Um dia ou um período com horário diferente do da semana, ou fechado:
          véspera de feriado, dezembro estendido, um domingo aberto. Vale no
          lugar do horário da semana; um dia bloqueado vale no lugar dele. O
          nome fica só aqui.
        </p>
      </div>

      {current.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          Nenhum horário especial programado.
        </p>
      ) : (
        <ul className="space-y-2">{current.map(renderRule)}</ul>
      )}

      {past.length > 0 && (
        <details className="group rounded-lg border">
          <summary className="flex min-h-11 cursor-pointer items-center px-3 text-sm font-medium select-none">
            Encerrados ({past.length})
          </summary>
          <ul className="space-y-2 p-3 pt-0">{past.map(renderRule)}</ul>
        </details>
      )}

      {/* scroll-mt: "Editar" rola até aqui, abaixo da navegação fixa. */}
      <div
        ref={formRef}
        className="bg-card min-w-0 scroll-mt-28 space-y-4 rounded-lg border p-4"
      >
        <h3 className="text-sm font-semibold">
          {isEditing ? "Editar horário especial" : "Novo horário especial"}
        </h3>

        <div className="space-y-1">
          <Label htmlFor={`${idPrefix}-name`}>Nome</Label>
          <Input
            id={`${idPrefix}-name`}
            value={form.name}
            maxLength={80}
            placeholder="Ex.: Natal"
            onChange={(event) => update({ name: event.target.value })}
          />
        </div>

        <div className={fieldPairClassName}>
          <div className="min-w-0 space-y-1">
            <Label htmlFor={`${idPrefix}-start`}>Data inicial</Label>
            <Input
              id={`${idPrefix}-start`}
              type="date"
              min={isEditing ? undefined : todayKey}
              value={form.startDate}
              onChange={(event) => update({ startDate: event.target.value })}
            />
          </div>
          <div className="min-w-0 space-y-1">
            <Label
              htmlFor={`${idPrefix}-end`}
              className="flex-wrap gap-x-1 gap-y-0.5 leading-tight"
            >
              Data final{" "}
              <span className="text-muted-foreground font-normal">
                (opcional)
              </span>
            </Label>
            <Input
              id={`${idPrefix}-end`}
              type="date"
              min={form.startDate || undefined}
              value={form.endDate}
              onChange={(event) => update({ endDate: event.target.value })}
            />
          </div>
        </div>

        <div
          role="radiogroup"
          aria-label="Tipo"
          className="bg-secondary grid grid-cols-1 gap-1 rounded-lg p-1 min-[420px]:grid-cols-2"
        >
          {(
            [
              ["open", "Abrir em horário diferente"],
              ["closed", "Fechado"],
            ] as const
          ).map(([kind, label]) => (
            <button
              key={kind}
              type="button"
              role="radio"
              aria-checked={form.kind === kind}
              onClick={() => update({ kind })}
              className={cn(
                "min-h-11 rounded-md px-2 py-1.5 text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:ring-[var(--brand-gold)] focus-visible:outline-none",
                form.kind === kind
                  ? "bg-brand text-brand-foreground shadow-sm"
                  : "text-foreground/70 hover:text-foreground",
              )}
            >
              {label}
            </button>
          ))}
        </div>

        {form.kind === "open" && (
          <div className="space-y-1">
            <div className={fieldPairClassName}>
              <div className="min-w-0 space-y-1">
                <Label htmlFor={`${idPrefix}-open`}>Abre às</Label>
                <Input
                  id={`${idPrefix}-open`}
                  type="time"
                  step={300}
                  value={form.open}
                  onChange={(event) => update({ open: event.target.value })}
                />
              </div>
              <div className="min-w-0 space-y-1">
                <Label htmlFor={`${idPrefix}-close`}>Fecha às</Label>
                <Input
                  id={`${idPrefix}-close`}
                  type="time"
                  step={300}
                  value={form.close}
                  aria-describedby={`${idPrefix}-close-hint`}
                  onChange={(event) => update({ close: event.target.value })}
                />
              </div>
            </div>
            <p
              id={`${idPrefix}-close-hint`}
              className="text-muted-foreground text-xs"
            >
              Para fechar à meia-noite, use 00:00.
            </p>
          </div>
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

        {formOverridden.length > 0 && (
          <BlockedDaysWarning days={formOverridden} />
        )}

        {formError && !isPristine && (
          <p className="text-destructive text-xs" role="alert">
            {formError}
          </p>
        )}

        <div className={cn("grid gap-3", isEditing && "grid-cols-2")}>
          {isEditing && (
            <Button
              variant="secondary"
              className="h-11 w-full"
              disabled={isPending}
              onClick={() => setForm(emptyForm())}
            >
              Cancelar
            </Button>
          )}
          <Button
            className="h-11 w-full"
            disabled={isPending || formError !== null}
            onClick={() => handleSave()}
          >
            {isPending
              ? "Salvando..."
              : isEditing
                ? "Salvar alterações"
                : "Criar horário especial"}
          </Button>
        </div>
      </div>

      <Dialog
        open={pending !== null}
        onOpenChange={(open) => {
          if (!open) setPending(null)
        }}
      >
        <DialogContent className="max-h-[85dvh] w-[90%] overflow-y-auto overscroll-contain rounded-lg">
          <DialogHeader>
            <DialogTitle>Agendamentos fora do horário</DialogTitle>
            <DialogDescription>
              {pending?.action === "delete"
                ? `Sem este horário especial, ${pending.bookings.length} agendamento(s) confirmado(s) fica(m) fora do horário de funcionamento. Excluir mesmo assim?`
                : `Com este horário especial, ${pending?.bookings.length} agendamento(s) confirmado(s) fica(m) fora do horário de funcionamento. Salvar mesmo assim?`}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-2">
            {pending?.bookings.map((booking) => (
              <div
                key={booking.id}
                className="bg-card flex items-center justify-between gap-3 rounded-lg border p-3"
              >
                <div className="min-w-0">
                  <p className="text-sm font-semibold break-words">
                    {booking.clientName}
                  </p>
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
                className="h-11 w-full"
                disabled={isPending}
              >
                Voltar
              </Button>
            </DialogClose>
            <Button
              variant={pending?.action === "delete" ? "destructive" : "default"}
              className="h-11 w-full"
              disabled={isPending}
              onClick={() =>
                pending?.action === "delete"
                  ? handleDelete(pending.id, true)
                  : handleSave(true)
              }
            >
              {isPending
                ? "Salvando..."
                : pending?.action === "delete"
                  ? "Excluir mesmo assim"
                  : "Salvar mesmo assim"}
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
            <DialogTitle>Excluir horário especial?</DialogTitle>
            <DialogDescription>
              {toDelete &&
                `${toDelete.name} (${formatSpecialPeriod(toDelete)}, ${describeHours(toDelete)}) deixa de valer, e esses dias voltam ao horário da semana.`}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="grid grid-cols-2 gap-3">
            <DialogClose asChild>
              <Button
                variant="secondary"
                className="h-11 w-full"
                disabled={isPending}
              >
                Voltar
              </Button>
            </DialogClose>
            <Button
              variant="destructive"
              className="h-11 w-full"
              disabled={isPending}
              onClick={() => toDelete && handleDelete(toDelete.id)}
            >
              {isPending ? "Excluindo..." : "Excluir"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  )
}

export default SpecialHoursSection
