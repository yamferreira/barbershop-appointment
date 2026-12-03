import Image from "next/image"
import { cn } from "@/app/_lib/utils"

// Proporção do viewBox do símbolo (850 × 960).
const SYMBOL_RATIO = 960 / 850

const sizes = {
  // Header do site: símbolo de 78px e "NOBRE" em 40px.
  lg: { symbol: 78, text: "text-[40px]", gap: "mt-[14px]" },
  // Telas internas e admin.
  sm: { symbol: 40, text: "text-[20px]", gap: "mt-[7px]" },
} as const

interface NobreLogoProps {
  size?: keyof typeof sizes
  className?: string
  priority?: boolean
}

/**
 * Logo da Nobre: símbolo centralizado com o nome "NOBRE" embaixo.
 *
 * O `letter-spacing` também entra depois da última letra, o que empurraria o
 * texto para a esquerda; o `margin-left` do mesmo valor compensa, e o nome
 * fica centralizado sob o símbolo.
 */
const NobreLogo = ({ size = "lg", className, priority }: NobreLogoProps) => {
  const { symbol, text, gap } = sizes[size]

  return (
    <span className={cn("flex flex-col items-center", className)}>
      <Image
        src="/nobre-simbolo.svg"
        alt=""
        width={symbol}
        height={Math.round(symbol * SYMBOL_RATIO)}
        // SVG: não passa pelo otimizador de imagens do Next.
        unoptimized
        priority={priority}
        style={{ width: symbol, height: "auto" }}
      />
      <span
        className={cn(
          "font-brand ml-[0.18em] leading-none font-semibold tracking-[0.18em] text-[var(--brand-gold-name)]",
          text,
          gap,
        )}
      >
        NOBRE
      </span>
    </span>
  )
}

export default NobreLogo
