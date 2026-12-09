"use client"

import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react"
import { ptBR } from "date-fns/locale"
import {
  addMonths,
  eachDayOfInterval,
  endOfMonth,
  endOfWeek,
  format,
  isBefore,
  isSameDay,
  isSameMonth,
  startOfMonth,
  startOfWeek,
  subMonths,
} from "date-fns"
import { useEffect, useState } from "react"
import {
  calendarDayFromKey,
  calendarDayKey,
  getBarbershopTodayKey,
} from "@/app/_lib/timezone"
import { cn } from "@/app/_lib/utils"

interface BookingCalendarProps {
  selected?: Date
  onSelect: (date: Date) => void
  disabled?: (date: Date) => boolean
  /**
   * Avisado quando o mês visível muda (e na primeira exibição), com o dia 1
   * dele: o fluxo de agendamento usa para buscar a ocupação de um mês fora da
   * janela já carregada antes de o cliente tocar num dia.
   */
  onVisibleMonthChange?: (monthStart: Date) => void
}

const capitalize = (text: string) =>
  text.charAt(0).toUpperCase() + text.slice(1)

const BookingCalendar = ({
  selected,
  onSelect,
  disabled,
  onVisibleMonthChange,
}: BookingCalendarProps) => {
  // "Hoje" é o de São Paulo, igual no HTML do servidor e no navegador.
  const todayKey = getBarbershopTodayKey()
  const today = calendarDayFromKey(todayKey)
  const [visibleMonth, setVisibleMonth] = useState(() =>
    startOfMonth(selected ?? today),
  )

  useEffect(() => {
    onVisibleMonthChange?.(visibleMonth)
    // Só a troca de mês interessa; a função pode mudar a cada render do pai.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleMonth])

  const weekdayLabels = eachDayOfInterval({
    start: startOfWeek(new Date(), { locale: ptBR }),
    end: endOfWeek(new Date(), { locale: ptBR }),
  }).map((day) => capitalize(format(day, "EEEEE", { locale: ptBR })))

  const days = eachDayOfInterval({
    start: startOfWeek(startOfMonth(visibleMonth), { locale: ptBR }),
    end: endOfWeek(endOfMonth(visibleMonth), { locale: ptBR }),
  })

  const isPastMonth = isBefore(visibleMonth, startOfMonth(today))
  const canGoToPreviousMonth = !isPastMonth

  const handleDayClick = (day: Date) => {
    if (disabled?.(day)) return
    if (!isSameMonth(day, visibleMonth)) setVisibleMonth(startOfMonth(day))
    onSelect(day)
  }

  // Cartão creme com texto musgo dentro do card escuro do fluxo. As cores são
  // diretas, não tokens: o tema do site é escuro e aqui o fundo é claro.
  return (
    <div className="rounded-xl bg-[var(--brand-cream)] p-4 text-[var(--brand-moss)] select-none">
      <div className="mb-4 flex items-center justify-between">
        <p className="text-base font-semibold tracking-tight">
          {capitalize(format(visibleMonth, "LLLL 'de' yyyy", { locale: ptBR }))}
        </p>
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label="Mês anterior"
            disabled={!canGoToPreviousMonth}
            onClick={() => setVisibleMonth((month) => subMonths(month, 1))}
            className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--brand-moss)]/70 transition-colors hover:bg-[var(--brand-moss)]/10 hover:text-[var(--brand-moss)] disabled:pointer-events-none disabled:opacity-30"
          >
            <ChevronLeftIcon className="h-4 w-4" />
          </button>
          <button
            type="button"
            aria-label="Próximo mês"
            onClick={() => setVisibleMonth((month) => addMonths(month, 1))}
            className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--brand-moss)]/70 transition-colors hover:bg-[var(--brand-moss)]/10 hover:text-[var(--brand-moss)]"
          >
            <ChevronRightIcon className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="grid grid-cols-7">
        {weekdayLabels.map((label, index) => (
          <div
            key={index}
            className="pb-2 text-center text-[11px] font-semibold tracking-wider text-[var(--brand-moss-muted)] uppercase"
          >
            {label}
          </div>
        ))}
      </div>

      <div className="grid grid-cols-7 gap-y-1">
        {days.map((day) => {
          const isOutside = !isSameMonth(day, visibleMonth)
          const isSelected = selected && isSameDay(day, selected)
          const isDisabled = disabled?.(day) ?? false
          const isCurrentDay = calendarDayKey(day) === todayKey

          return (
            <div
              key={day.toISOString()}
              className="flex items-center justify-center py-0.5"
            >
              <button
                type="button"
                disabled={isDisabled}
                aria-current={isCurrentDay ? "date" : undefined}
                aria-pressed={isSelected}
                aria-label={format(day, "d 'de' MMMM", { locale: ptBR })}
                onClick={() => handleDayClick(day)}
                className={cn(
                  "relative flex aspect-square w-9 items-center justify-center rounded-full text-sm font-medium tabular-nums transition-all duration-150",
                  isOutside && "text-[var(--brand-moss)]/40",
                  !isOutside && !isSelected && "text-[var(--brand-moss)]",
                  !isDisabled &&
                    !isSelected &&
                    !isCurrentDay &&
                    "hover:bg-[var(--brand-moss)]/10 active:scale-90",
                  // Hoje: círculo musgo com o número dourado.
                  isCurrentDay &&
                    !isSelected &&
                    "bg-[var(--brand-moss)] font-semibold text-[var(--brand-gold)] active:scale-90",
                  isSelected &&
                    "bg-[var(--brand-gold)] font-semibold text-[var(--brand-moss)] shadow-[var(--brand-gold)]/40 shadow-md",
                  isDisabled &&
                    "pointer-events-none text-[var(--brand-day-disabled)] line-through decoration-1",
                )}
              >
                {format(day, "d")}
              </button>
            </div>
          )
        })}
      </div>
    </div>
  )
}

export default BookingCalendar
