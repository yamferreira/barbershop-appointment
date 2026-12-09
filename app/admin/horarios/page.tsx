import AdminScheduleTabs from "@/app/_components/ui/admin-schedule-tabs"
import BusinessHoursForm from "@/app/_components/ui/business-hours-form"
import SpecialHoursSection, {
  type AdminBlockedDay,
  type AdminSpecialHours,
} from "@/app/_components/ui/special-hours-section"
import { dateOnlyToDayKey, dayKeyToDateOnly } from "@/app/_lib/date-only"
import { db } from "@/app/_lib/prisma"
import { getScheduleConfig } from "@/app/_lib/schedule-config"
import { requireBarbeiro } from "@/app/_lib/auth"
import { getBarbershopTodayKey } from "@/app/_lib/timezone"

// A página exige barbeiro aqui mesmo (além do layout), e as actions conferem
// de novo.
const AdminHorariosPage = async () => {
  // Primeira linha, antes de qualquer consulta: a página confere o acesso
  // sozinha, sem depender do layout de /admin.
  await requireBarbeiro()

  const today = dayKeyToDateOnly(getBarbershopTodayKey())
  const [schedule, specialRows, barbers, blockedRows] = await Promise.all([
    getScheduleConfig(),
    db.specialHours.findMany({
      include: { barber: { select: { name: true } } },
      orderBy: [{ startDate: "asc" }, { endDate: "asc" }],
    }),
    db.barber.findMany({
      where: { active: true },
      select: { id: true, name: true },
      orderBy: [{ createdAt: "asc" }, { name: "asc" }],
    }),
    // Só de hoje em diante: o aviso é sobre o que ainda vai valer.
    db.blockedDate.findMany({
      where: { date: { gte: today } },
      select: {
        date: true,
        barberId: true,
        barber: { select: { name: true } },
      },
      orderBy: { date: "asc" },
    }),
  ])

  // Dias como "yyyy-MM-dd" (as colunas são `@db.Date`): o client formata sem
  // depender do fuso de quem executa.
  const specialHours: AdminSpecialHours[] = specialRows.map((rule) => ({
    id: rule.id,
    name: rule.name,
    startDate: dateOnlyToDayKey(rule.startDate),
    endDate: dateOnlyToDayKey(rule.endDate),
    closed: rule.closed,
    openMinute: rule.openMinute,
    closeMinute: rule.closeMinute,
    barberId: rule.barberId,
    barberName: rule.barber?.name ?? null,
  }))
  const blockedDays: AdminBlockedDay[] = blockedRows.map((blocked) => ({
    date: dateOnlyToDayKey(blocked.date),
    barberId: blocked.barberId,
    barberName: blocked.barber?.name ?? null,
  }))

  return (
    <div className="space-y-6 p-5">
      <AdminScheduleTabs active="/admin/horarios" />
      <h1 className="text-xl font-bold">Horário de funcionamento</h1>
      <BusinessHoursForm initial={schedule} />
      <SpecialHoursSection
        specialHours={specialHours}
        barbers={barbers}
        blockedDays={blockedDays}
      />
    </div>
  )
}

export default AdminHorariosPage
