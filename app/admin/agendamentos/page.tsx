import { format } from "date-fns"
import { ptBR } from "date-fns/locale"
import { requireBarbeiro } from "@/app/_lib/auth"
import { db } from "@/app/_lib/prisma"
import AdminMonthCalendar from "@/app/_components/ui/admin-month-calendar"
import AdminDayAgenda from "@/app/_components/ui/admin-day-agenda"
import AdminBarberFilter from "@/app/_components/ui/admin-barber-filter"
import { getMonthGridRange } from "@/app/_lib/calendar-grid"
import { serviceDisplayOrder } from "@/app/_lib/booking-display"
import { groupDayAgenda } from "@/app/_lib/admin-day-agenda"
import { resolveHighlight } from "@/app/_lib/booking-highlight"
import BookingHighlighter from "@/app/_components/ui/booking-highlighter"
import { findDayTimeBlocks } from "@/app/_lib/time-block-store"
import {
  calendarDayFromKey,
  calendarDayKey,
  getBarbershopDayRange,
  getBarbershopTodayKey,
  isDayKey,
} from "@/app/_lib/timezone"
import { getMonthBookingCounts } from "./actions"

interface AdminAgendamentosPageProps {
  searchParams: Promise<{
    data?: string
    barbeiro?: string
    destaque?: string | string[]
  }>
}

const AdminAgendamentosPage = async ({
  searchParams,
}: AdminAgendamentosPageProps) => {
  // Primeira linha, antes de qualquer consulta: a página confere o acesso
  // sozinha, sem depender do layout de /admin.
  await requireBarbeiro()

  const { data, barbeiro, destaque } = await searchParams
  // Sem `?data=` (ou com uma inválida), hoje em São Paulo, não no servidor.
  const selectedDay = isDayKey(data) ? data : getBarbershopTodayKey()
  // Data de parede, só para a grade do mês e o título.
  const selectedDate = calendarDayFromKey(selectedDay)
  const dayRange = getBarbershopDayRange(selectedDay)

  const { start: gridStart, end: gridEnd } = getMonthGridRange(selectedDate)

  // Admin enxerga todos os barbeiros (inclusive inativos, que ainda podem ter
  // agendamentos). Um id desconhecido na URL vira "Todos".
  //
  // Com um só barbeiro ativo o filtro some e a lista mostra tudo, inclusive o
  // histórico de quem saiu. Um `?barbeiro=` que tenha ficado na URL é ignorado:
  // sem o filtro na tela, não haveria como voltar para "Todos".
  const barbers = await db.barber.findMany({
    select: { id: true, name: true, active: true },
    orderBy: [{ createdAt: "asc" }, { name: "asc" }],
  })
  const activeBarbers = barbers.filter((barber) => barber.active)
  const showBarberFilter = activeBarbers.length > 1
  const soleActiveBarberId =
    activeBarbers.length === 1 ? activeBarbers[0].id : undefined
  const selectedBarberId = showBarberFilter
    ? barbers.find((barber) => barber.id === barbeiro)?.id
    : undefined

  const [bookings, monthCounts, dayTimeBlocks] = await Promise.all([
    db.booking.findMany({
      where: {
        ...(selectedBarberId && { barberId: selectedBarberId }),
        date: { gte: dayRange.start, lt: dayRange.end },
      },
      include: {
        services: { include: { service: true }, ...serviceDisplayOrder },
        user: true,
        barber: { select: { name: true } },
      },
      // Sem filtro de status: o dia mostra todos, e `groupDayAgenda` agrupa.
      orderBy: [{ status: "asc" }, { date: "asc" }],
    }),
    getMonthBookingCounts({
      from: calendarDayKey(gridStart),
      to: calendarDayKey(gridEnd),
      barberId: selectedBarberId,
    }),
    // Os do barbeiro filtrado e os da barbearia inteira; em "Todos", todos.
    findDayTimeBlocks({ dayKey: selectedDay, barberId: selectedBarberId }),
  ])

  // A agenda real do dia, agrupada: Confirmados (com os bloqueios de
  // horário entre eles, pela hora) → Concluídos → Cancelados.
  const barberNames = new Map(barbers.map((barber) => [barber.id, barber.name]))
  const agenda = groupDayAgenda(bookings, dayTimeBlocks, selectedDay)
  const serverNow = Date.now()
  // `?destaque=` (do toque no aviso push): só um filtro sobre os agendamentos
  // que o dia já carregou, em qualquer status. Id fora do formato é ignorado,
  // e o valor nunca é escrito na página.
  const highlight = resolveHighlight(agenda, destaque)

  return (
    <div className="space-y-6 p-5">
      <h1 className="text-xl font-bold">Agendamentos</h1>

      {showBarberFilter && (
        <AdminBarberFilter
          barbers={barbers}
          selectedBarberId={selectedBarberId}
          basePath="/admin/agendamentos"
          params={{ data }}
        />
      )}

      <AdminMonthCalendar
        selectedDay={selectedDay}
        initialMonthCounts={monthCounts}
        barberId={selectedBarberId}
      />

      {/* scroll-mt: a rolagem até aqui para abaixo da navegação fixa do admin. */}
      <div id="agendamentos-do-dia" className="scroll-mt-28 space-y-3">
        <h2 className="text-xs font-bold text-[var(--brand-gold)] uppercase">
          {format(selectedDate, "dd 'de' MMMM", { locale: ptBR })}
        </h2>

        {highlight.kind === "missing" && (
          <p
            role="status"
            className="text-muted-foreground rounded-lg border border-[var(--brand-gold-border)] px-4 py-2 text-sm"
          >
            Agendamento não encontrado neste dia.
          </p>
        )}

        {bookings.length === 0 && (
          <p className="text-muted-foreground text-sm">
            Nenhum agendamento nesse dia.
          </p>
        )}

        <AdminDayAgenda
          agenda={agenda}
          soleActiveBarberId={soleActiveBarberId}
          serverNow={serverNow}
          blockLabel={(block) =>
            // Em "Todos", o bloqueio de um barbeiro diz de quem é.
            !selectedBarberId && showBarberFilter && block.barberId
              ? `${block.name} · ${barberNames.get(block.barberId) ?? ""}`
              : block.name
          }
        />
        <BookingHighlighter state={highlight} />
      </div>
    </div>
  )
}

export default AdminAgendamentosPage
