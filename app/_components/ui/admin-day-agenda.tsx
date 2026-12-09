import type { ComponentProps } from "react"
import type { DayAgenda } from "@/app/_lib/admin-day-agenda"
import { minutesToTime } from "@/app/_lib/schedule-engine"
import AdminBookingItem from "./admin-booking-item"

type ItemBooking = ComponentProps<typeof AdminBookingItem>["booking"]
type AgendaBlock = { id: string; start: number; end: number }

interface AdminDayAgendaProps<K extends AgendaBlock> {
  agenda: DayAgenda<ItemBooking, K>
  soleActiveBarberId?: string
  serverNow: number
  /** Texto da linha do bloqueio (nome e, em "Todos", de quem é). */
  blockLabel?: (block: K) => string
}

const Group = ({
  title,
  count,
  children,
}: {
  title: string
  count: number
  children: React.ReactNode
}) => (
  <section className="space-y-3">
    <h3 className="text-muted-foreground text-xs font-semibold uppercase">
      {title} · {count}
    </h3>
    <div className="space-y-3">{children}</div>
  </section>
)

/**
 * Agenda do dia no admin, em grupos: Confirmados → Concluídos → Cancelados.
 * Grupo vazio não aparece.
 */
const AdminDayAgenda = <K extends AgendaBlock>({
  agenda,
  soleActiveBarberId,
  serverNow,
  blockLabel,
}: AdminDayAgendaProps<K>) => {
  const item = (booking: ItemBooking) => (
    <AdminBookingItem
      key={booking.id}
      booking={booking}
      soleActiveBarberId={soleActiveBarberId}
      serverNow={serverNow}
    />
  )
  const confirmedCount = agenda.confirmed.filter(
    (entry) => entry.kind === "booking",
  ).length

  return (
    <div className="space-y-6">
      {agenda.confirmed.length > 0 && (
        <Group title="Confirmados" count={confirmedCount}>
          {agenda.confirmed.map((entry) =>
            entry.kind === "booking" ? (
              item(entry.booking)
            ) : (
              // Linha discreta, sem ação: só para o barbeiro ver a agenda
              // como o cliente vê. Editar fica em /admin/bloqueios.
              <div
                key={`block-${entry.block.id}`}
                className="text-muted-foreground flex items-center justify-between gap-3 rounded-lg border border-dashed border-[var(--brand-gold-border)] bg-[var(--brand-moss-muted)]/15 px-4 py-2 text-sm"
              >
                <span className="min-w-0 truncate">
                  {blockLabel?.(entry.block)}
                </span>
                <span className="shrink-0 tabular-nums">
                  {minutesToTime(entry.block.start)}–
                  {minutesToTime(entry.block.end)}
                </span>
              </div>
            ),
          )}
        </Group>
      )}
      {agenda.completed.length > 0 && (
        <Group title="Concluídos" count={agenda.completed.length}>
          {agenda.completed.map(item)}
        </Group>
      )}
      {agenda.cancelled.length > 0 && (
        <Group title="Cancelados" count={agenda.cancelled.length}>
          {agenda.cancelled.map(item)}
        </Group>
      )}
    </div>
  )
}

export default AdminDayAgenda
