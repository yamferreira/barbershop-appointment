"use client"

import { cn } from "@/app/_lib/utils"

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

export default Switch
