import type { Metadata } from "next"
import { notFound } from "next/navigation"
import Header from "@/app/_components/ui/header"
import BookingLinkView from "@/app/_components/ui/booking-link-view"
import { findBookingByToken } from "@/app/_lib/booking-access"
import { hasMultipleActiveBarbers } from "@/app/_lib/barbers"

/**
 * /agendamento/<token> — o link privado do agendamento: quem tem o link vê os
 * detalhes e pode cancelar, sem conta.
 *
 * O token é a credencial. Por isso:
 * - token malformado, inexistente ou de agendamento fora da janela do link dão
 *   o MESMO 404 (`notFound()`), sem dizer qual foi;
 * - renderização sempre dinâmica, sem cache (`no-store`, também nos headers do
 *   `next.config.ts`);
 * - fora de buscador e sem Referer: o endereço não vaza para os links que a
 *   página abre (Google Agenda, WhatsApp, login do Google);
 * - o telefone sai só com os 4 últimos dígitos.
 */

export const dynamic = "force-dynamic"

export const metadata: Metadata = {
  title: "Seu agendamento | Nobre Barbearia",
  robots: { index: false, follow: false, nocache: true },
  referrer: "no-referrer",
}

interface BookingLinkPageProps {
  params: Promise<{ token: string }>
}

const BookingLinkPage = async ({ params }: BookingLinkPageProps) => {
  const { token } = await params
  const booking = await findBookingByToken(token)
  if (!booking) notFound()
  const showBarber = await hasMultipleActiveBarbers()

  return (
    <div className="flex flex-1 flex-col">
      <Header />
      <main className="bg-background text-foreground flex flex-1 flex-col px-5 py-6">
        <div className="mx-auto w-full max-w-xl">
          <BookingLinkView
            token={token}
            // Campo a campo: o id do agendamento e o telefone completo não
            // descem para o navegador.
            booking={{
              status: booking.status,
              date: booking.date,
              durationMinutes: booking.durationMinutes,
              serviceNames: booking.serviceNames,
              totalPrice: booking.totalPrice,
              clientName: booking.clientName,
              phoneTail: booking.phoneTail,
              barberName: showBarber ? booking.barberName : undefined,
              barbershopName: booking.barbershopName,
              address: booking.address,
              whatsAppNumber: booking.whatsAppNumber,
              canCancel: booking.canCancel,
              ownership: booking.ownership,
              isLoggedIn: booking.isLoggedIn,
            }}
          />
        </div>
      </main>
    </div>
  )
}

export default BookingLinkPage
