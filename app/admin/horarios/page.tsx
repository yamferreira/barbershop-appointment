import AdminScheduleTabs from "@/app/_components/ui/admin-schedule-tabs"
import BusinessHoursForm from "@/app/_components/ui/business-hours-form"
import { getScheduleConfig } from "@/app/_lib/schedule-config"
import { requireBarbeiro } from "@/app/_lib/auth"

// A página exige barbeiro aqui mesmo (além do layout), e a action confere de
// novo.
const AdminHorariosPage = async () => {
  // Primeira linha, antes de qualquer consulta: a página confere o acesso
  // sozinha, sem depender do layout de /admin.
  await requireBarbeiro()

  const schedule = await getScheduleConfig()

  return (
    <div className="space-y-6 p-5">
      <AdminScheduleTabs active="/admin/horarios" />
      <h1 className="text-xl font-bold">Horário de funcionamento</h1>
      <BusinessHoursForm initial={schedule} />
    </div>
  )
}

export default AdminHorariosPage
