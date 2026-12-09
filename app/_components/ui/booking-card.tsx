import type { ReactNode } from "react"
import { formatBookingEnd } from "../../_lib/booking-display"
import { formatInBarbershopTz } from "../../_lib/timezone"
import { Badge } from "./badge"
import { Card, CardContent } from "./card"
import NobreLogo from "./nobre-logo"

/**
 * Visual do card de um agendamento, sem dados nem ações próprias: o card da
 * conta (`BookingItem`, no servidor) e o do aparelho (`GuestBookingItem`, no
 * navegador) usam este mesmo, então os dois ficam idênticos.
 */
interface BookingCardProps {
  serviceNames: string
  date: Date
  durationMinutes: number
  isConfirmed: boolean
  barbershopName?: string
  /** Com um só barbeiro ativo o "com Fulano" é redundante: fica de fora. */
  barberName?: string
  /** Botões embaixo, à esquerda (cancelar, ver detalhes). */
  actions?: ReactNode
}

const BookingCard = ({
  serviceNames,
  date,
  durationMinutes,
  isConfirmed,
  barbershopName,
  barberName,
  actions,
}: BookingCardProps) => (
  <Card>
    <CardContent className="flex justify-between p-0">
      <div className="flex min-w-0 flex-1 flex-col gap-2 py-5 pl-5">
        <Badge
          className="w-fit"
          variant={isConfirmed ? "default" : "secondary"}
        >
          {isConfirmed ? "Confirmado" : "Finalizado"}
        </Badge>
        <h3 className="truncate font-semibold">{serviceNames}</h3>

        {barbershopName && (
          <div className="flex min-w-0 items-center gap-2">
            {/* Logo da casa, e não a foto da barbearia salva no banco. */}
            <span className="flex size-6 shrink-0 items-center justify-center rounded-full border border-[var(--brand-gold-line)] bg-[var(--brand-moss)]">
              <NobreLogo size="xs" variant="symbol" />
            </span>
            <p className="truncate text-sm">{barbershopName}</p>
          </div>
        )}

        {barberName && (
          <p className="text-muted-foreground truncate text-sm">
            com {barberName}
          </p>
        )}

        {actions}
      </div>
      <div className="flex shrink-0 flex-col items-center justify-center border-l px-5 py-5">
        <p className="text-sm capitalize">
          {formatInBarbershopTz(date, "MMMM")}
        </p>
        <p className="text-2xl">{formatInBarbershopTz(date, "dd")}</p>
        {/* Com vários serviços o início sozinho não diz quanto tempo o
            cliente vai ficar; a faixa diz. */}
        <p className="text-sm">{formatInBarbershopTz(date, "HH:mm")}</p>
        <p className="text-muted-foreground text-xs">
          até {formatBookingEnd(date, durationMinutes)}
        </p>
      </div>
    </CardContent>
  </Card>
)

export default BookingCard
