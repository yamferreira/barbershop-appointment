import { formatInBarbershopTz } from "@/app/_lib/timezone"
import type {
  Barber,
  Booking,
  BarbershopService,
  User,
  BookingStatus,
} from "@/app/generated/prisma"
import {
  formatBookingEnd,
  formatServiceNames,
  bookingClientName,
  NO_CLIENT_NAME,
} from "@/app/_lib/booking-display"
import { bookingElementId } from "@/app/_lib/booking-highlight"
import { Card, CardContent } from "./card"
import { Badge } from "./badge"
import AdminBookingActions from "./admin-booking-actions"
import BookingPhone from "./booking-phone"
import ReopenBookingDialog from "./reopen-booking-dialog"
import RescheduleBookingDialog from "./reschedule-booking-dialog"

interface AdminBookingItemProps {
  booking: Booking & {
    barber: Pick<Barber, "name">
    services: { service: BarbershopService }[]
    user: User | null
  }
  /**
   * Id do único barbeiro ativo, quando há exatamente um. Agendamento dele não
   * precisa dizer quem atende; o de um barbeiro inativo continua dizendo, para
   * o histórico de quem saiu ficar legível.
   */
  soleActiveBarberId?: string
  /** Relógio do servidor na renderização (ver `AdminBookingActions`). */
  serverNow: number
}

const statusLabel: Record<BookingStatus, string> = {
  CONFIRMADO: "Confirmado",
  CONCLUIDO: "Concluído",
  CANCELADO: "Cancelado",
}

// Cores fixas, independentes da paleta: o status precisa continuar
// reconhecível à primeira vista (o dourado do Badge "default" é destaque, não
// status). Tons claros sobre fundo translúcido, legíveis no card musgo.
const statusClassName: Record<BookingStatus, string> = {
  CONFIRMADO: "border-sky-300/40 bg-sky-300/10 text-sky-200",
  CONCLUIDO: "border-emerald-300/40 bg-emerald-300/10 text-emerald-200",
  CANCELADO: "border-red-300/40 bg-red-300/10 text-red-200",
}

const AdminBookingItem = ({
  booking,
  soleActiveBarberId,
  serverNow,
}: AdminBookingItemProps) => {
  const showBarber = booking.barberId !== soleActiveBarberId

  return (
    // O id é o alvo do destaque vindo do aviso push (BookingHighlighter).
    <Card id={bookingElementId(booking.id)}>
      <CardContent className="flex items-center justify-between gap-3 p-5">
        <div className="space-y-1">
          <Badge variant="outline" className={statusClassName[booking.status]}>
            {statusLabel[booking.status]}
          </Badge>
          <p className="font-semibold">
            {bookingClientName(booking) ?? NO_CLIENT_NAME}
          </p>
          <BookingPhone phone={booking.guestPhone} />
          <p className="text-muted-foreground text-sm">
            {formatServiceNames(booking.services)}
          </p>
          {showBarber && (
            <p className="text-muted-foreground text-sm">
              Barbeiro: {booking.barber.name}
            </p>
          )}
          {booking.status === "CONFIRMADO" && (
            <AdminBookingActions
              bookingId={booking.id}
              date={booking.date}
              serverNow={serverNow}
            >
              <RescheduleBookingDialog
                bookingId={booking.id}
                currentDate={booking.date}
              />
            </AdminBookingActions>
          )}
          {booking.status === "CONCLUIDO" && (
            <ReopenBookingDialog bookingId={booking.id} />
          )}
        </div>

        {/* O barbeiro precisa da faixa, não do início: é ela que diz quando a
            cadeira volta a ficar livre. */}
        <div className="shrink-0 text-right">
          <p className="text-lg font-bold">
            {formatInBarbershopTz(booking.date, "HH:mm")}
          </p>
          <p className="text-muted-foreground text-xs">
            até {formatBookingEnd(booking.date, booking.durationMinutes)}
          </p>
        </div>
      </CardContent>
    </Card>
  )
}

export default AdminBookingItem
