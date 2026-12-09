import { isFuture } from "date-fns"
import BookingCard from "./booking-card"
import CancelBookingDialog from "./cancel-booking-dialog"
import { formatServiceNames } from "../../_lib/booking-display"
import type {
  Barber,
  Barbershop,
  Booking,
  BarbershopService,
} from "../../generated/prisma"

interface BookingItemProps {
  booking: Booking & {
    barber: Pick<Barber, "name">
    services: {
      service: BarbershopService & {
        barbershop: Barbershop
      }
    }[]
  }
  /** Com um só barbeiro ativo o "com Fulano" é redundante e fica de fora. */
  showBarber?: boolean
}

/** Agendamento da conta logada (home e /bookings). */
const BookingItem = ({ booking, showBarber = true }: BookingItemProps) => {
  const isConfirmed = isFuture(booking.date)
  // Todo serviço do agendamento é da mesma barbearia, então o primeiro
  // responde por todos.
  const barbershop = booking.services[0]?.service.barbershop

  return (
    <BookingCard
      serviceNames={formatServiceNames(booking.services)}
      date={booking.date}
      durationMinutes={booking.durationMinutes}
      isConfirmed={isConfirmed}
      barbershopName={barbershop?.name}
      barberName={showBarber ? booking.barber.name : undefined}
      actions={isConfirmed && <CancelBookingDialog bookingId={booking.id} />}
    />
  )
}

export default BookingItem
