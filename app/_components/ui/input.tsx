import * as React from "react"

import { cn } from "@/app/_lib/utils"

function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        "file:text-foreground placeholder:text-muted-foreground selection:bg-primary selection:text-primary-foreground border-input flex h-11 w-full max-w-full min-w-0 rounded-md border bg-[var(--brand-page)] px-3 py-1 text-base shadow-xs transition-[color,box-shadow] outline-none file:inline-flex file:h-7 file:border-0 file:bg-transparent file:text-sm file:font-medium disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 md:text-sm",
        "focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]",
        // Data e hora nativas: sem a aparência do sistema, o Safari do iOS
        // respeita a largura do campo em vez da largura mínima própria (que
        // fazia um campo invadir o vizinho), e o valor fica à esquerda como
        // nos outros campos.
        "[&::-webkit-date-and-time-value]:text-left [&[type=date]]:appearance-none [&[type=time]]:appearance-none",
        "aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive",
        className,
      )}
      {...props}
    />
  )
}

export { Input }
