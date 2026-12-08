import { format } from "date-fns"
import { ptBR } from "date-fns/locale"
import { requireBarbeiro } from "@/app/_lib/auth"
import { db } from "@/app/_lib/prisma"
import { dateOnlyToDayKey, fromDateOnly } from "@/app/_lib/date-only"
import AdminScheduleTabs from "@/app/_components/ui/admin-schedule-tabs"
import BlockDateForm from "@/app/_components/ui/block-date-form"
import SyncHolidaysButton from "@/app/_components/ui/sync-holidays-button"
import UnblockDateButton from "@/app/_components/ui/unblock-date-button"
import TimeBlockSection, {
  type AdminTimeBlock,
} from "@/app/_components/ui/time-block-section"

const AdminBloqueiosPage = async () => {
  // Primeira linha, antes de qualquer consulta: a página confere o acesso
  // sozinha, sem depender do layout de /admin.
  await requireBarbeiro()

  const [blockedDates, barbers, timeBlockRows] = await Promise.all([
    db.blockedDate.findMany({
      include: { barber: { select: { name: true } } },
      orderBy: {
        date: "asc",
      },
    }),
    db.barber.findMany({
      where: { active: true },
      select: { id: true, name: true },
      orderBy: [{ createdAt: "asc" }, { name: "asc" }],
    }),
    db.timeBlock.findMany({
      include: { barber: { select: { name: true } } },
      orderBy: [
        { active: "desc" },
        { startMinute: "asc" },
        { createdAt: "asc" },
      ],
    }),
  ])

  // Dias como "yyyy-MM-dd" (a coluna é `@db.Date`): o client formata sem
  // depender do fuso de quem executa.
  const timeBlocks: AdminTimeBlock[] = timeBlockRows.map((block) => ({
    id: block.id,
    name: block.name,
    startMinute: block.startMinute,
    endMinute: block.endMinute,
    date: block.date ? dateOnlyToDayKey(block.date) : null,
    weekdays: block.weekdays ?? [],
    validFrom: block.validFrom ? dateOnlyToDayKey(block.validFrom) : null,
    validUntil: block.validUntil ? dateOnlyToDayKey(block.validUntil) : null,
    active: block.active,
    barberId: block.barberId,
    barberName: block.barber?.name ?? null,
  }))

  return (
    <div className="space-y-6 p-5">
      <AdminScheduleTabs active="/admin/bloqueios" />
      <h1 className="text-xl font-bold">Bloqueios</h1>

      <h2 className="text-xs font-bold text-[var(--brand-gold)] uppercase">
        Bloquear dia
      </h2>
      <BlockDateForm barbers={barbers} />

      <div className="space-y-2">
        <h2 className="text-xs font-bold text-[var(--brand-gold)] uppercase">
          Feriados nacionais
        </h2>
        <p className="text-muted-foreground text-sm">
          Bloqueia de uma vez os feriados nacionais deste ano e do próximo.
          Feriados de dezembro não entram e continuam sendo decisão sua.
        </p>
        <SyncHolidaysButton />
      </div>

      <div className="space-y-3">
        <h2 className="text-xs font-bold text-[var(--brand-gold)] uppercase">
          Dias bloqueados
        </h2>

        {blockedDates.length === 0 && (
          <p className="text-muted-foreground text-sm">Nenhum dia bloqueado.</p>
        )}

        {blockedDates.map((blockedDate) => (
          <div
            key={blockedDate.id}
            className="bg-card flex items-center justify-between gap-3 rounded-lg border p-3"
          >
            <div>
              <p className="text-sm font-semibold capitalize">
                {format(
                  fromDateOnly(blockedDate.date),
                  "dd 'de' MMMM 'de' yyyy",
                  {
                    locale: ptBR,
                  },
                )}
              </p>
              <p className="text-muted-foreground text-sm">
                {blockedDate.reason ?? "Sem motivo informado"}
              </p>
              <p className="text-muted-foreground text-xs">
                {blockedDate.barber
                  ? `Só ${blockedDate.barber.name}`
                  : "Barbearia inteira"}
              </p>
            </div>

            <UnblockDateButton blockedDateId={blockedDate.id} />
          </div>
        ))}
      </div>

      <div className="border-t border-[var(--brand-gold-line)] pt-6">
        <TimeBlockSection timeBlocks={timeBlocks} barbers={barbers} />
      </div>
    </div>
  )
}

export default AdminBloqueiosPage
