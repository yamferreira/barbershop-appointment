"use client"

import type { BarbershopService } from "../../generated/prisma"
import { CheckIcon } from "lucide-react"
import ServiceImage from "./service-image"
import { Button } from "./button"
import { Card, CardContent } from "./card"
import BookingCalendar from "./booking-calendar"
import { Input } from "./input"
import { Label } from "./label"
import { ptBR } from "date-fns/locale"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { endOfMonth, format } from "date-fns"
import { useSession } from "next-auth/react"
import { createBooking } from "@/app/_actions/create-booking"
import { isValidPhone, maskPhone, normalizePhone } from "@/app/_lib/phone"
import { getBlockedDates } from "@/app/_actions/get-blocked-dates"
import { getOccupancy } from "@/app/_actions/get-occupancy"
import { formatDuration } from "@/app/_lib/schedule"
import {
  calculateBookingTotals,
  getGroupingThresholdMinutes,
} from "@/app/_lib/booking-totals"
import type { PublicSchedule } from "@/app/_lib/schedule-engine"
import {
  type BarberOption,
  computeDayOffer,
  type DayBlock,
  isDayUnavailable,
  singleFlight,
} from "@/app/_lib/booking-offer"
import {
  coversDay,
  createLatestRequestGuard,
  findWindowForDay,
  type OccupancyRange,
  type OccupancyWindow,
  windowForDay,
} from "@/app/_lib/occupancy"
import {
  barbershopDateTime,
  calendarDayFromKey,
  calendarDayKey,
  getBarbershopTodayKey,
} from "@/app/_lib/timezone"
import { cn } from "@/app/_lib/utils"
import { formatPrice } from "@/app/_lib/booking-display"
import {
  GUEST_BOOKINGS_CHANGED,
  readGuestTokens,
  rememberGuestToken,
} from "@/app/_lib/guest-bookings-storage"
import { getGuestBookings } from "@/app/_actions/get-guest-bookings"
import { MAX_ACTIVE_BOOKINGS_GUEST } from "@/app/_lib/booking-limits"
import {
  type BookingDraft,
  saveBookingDraft,
  takeBookingDraft,
} from "@/app/_lib/booking-draft"
import BookingLoginNotice from "./booking-login-notice"
import { OpenInBrowserNotice } from "./open-in-browser"
import { useInAppBrowser } from "@/app/_hooks/use-in-app-browser"
import { toast } from "sonner"
import BookingConfirmation, {
  type ConfirmationBarbershop,
  type ConfirmedBooking,
} from "./booking-confirmation"

type ServiceWithNumberPrice = Omit<BarbershopService, "price"> & {
  price: number
}

/** Janelas de ocupação guardadas no navegador (as mais recentes). */
const MAX_CACHED_WINDOWS = 3

/** Horário escolhido: o barbeiro vem junto, porque cada seção tem o seu. */
interface SelectedSlot {
  barberId: string
  time: string
}

interface BookingFlowProps {
  services: ServiceWithNumberPrice[]
  /**
   * Nome, endereço e WhatsApp (55 + dígitos, ou `null`) da barbearia, para o
   * resumo e a tela de confirmação. Tudo já público em /barbershop.
   */
  barbershop: ConfirmationBarbershop
  barbers: BarberOption[]
  /**
   * Telefone (só dígitos) do último agendamento do usuário logado, para
   * pré-preencher o campo. Continua editável.
   */
  defaultPhone?: string | null
  /**
   * Horário de funcionamento e ajustes da oferta, lidos no servidor pela
   * home. Só números e booleanos: dias abertos, abertura, fechamento, grade,
   * agrupamento, antecedência e as faixas dos bloqueios de horário (sem o
   * nome).
   */
  schedule: PublicSchedule
}

/**
 * Último card do grid quando ele sobra sozinho na linha: fica com a largura de
 * uma coluna, no centro. Em 2 colunas (celular) ocupa a linha inteira e se
 * centraliza com metade da largura menos meio `gap-3`; em 3 colunas (`sm`) vai
 * para a coluna do meio.
 */
const lastServiceCardClassName = (count: number) =>
  cn(
    count % 2 === 1 && "col-span-2 mx-auto w-[calc(50%-0.375rem)]",
    count % 2 === 1 && "sm:col-span-1 sm:mx-0 sm:w-auto",
    count % 3 === 1 && "sm:col-start-2",
  )

const BookingFlow = ({
  services,
  barbershop,
  barbers,
  defaultPhone,
  schedule,
}: BookingFlowProps) => {
  const { data, status: sessionStatus } = useSession()
  // Navegador embutido (Instagram...): aviso para abrir no navegador do
  // celular. `null` no servidor e nos navegadores comuns.
  const inAppBrowser = useInAppBrowser()
  const flowRef = useRef<HTMLDivElement>(null)
  const [selectedServiceIds, setSelectedServiceIds] = useState<Set<string>>(
    new Set(),
  )
  const [showBookingDetails, setShowBookingDetails] = useState(false)
  const [selectedDay, setSelectedDay] = useState<Date | undefined>(undefined)
  const [selectedSlot, setSelectedSlot] = useState<SelectedSlot | undefined>(
    undefined,
  )
  // Ocupação por janela de dias, carregada de uma vez: tocar num dia só
  // filtra o que já está aqui. `null` em `blockedDates` = ainda carregando.
  const [windows, setWindows] = useState<OccupancyWindow[]>([])
  const [pendingRange, setPendingRange] = useState<OccupancyRange | null>(null)
  // Espelho síncrono de `pendingRange`: dois efeitos do mesmo commit não
  // pedem a mesma janela duas vezes.
  const pendingRangeRef = useRef<OccupancyRange | null>(null)
  const [blockedDates, setBlockedDates] = useState<DayBlock[] | null>(null)
  const [loadError, setLoadError] = useState(false)
  // Só a resposta do último pedido de ocupação é aplicada.
  const requestGuard = useRef(createLatestRequestGuard()).current
  const [isSubmitting, setIsSubmitting] = useState(false)
  // Trava síncrona do Confirmar: o segundo clique (ou Enter, ou toque
  // repetido) antes de a tela re-renderizar não dispara outro envio.
  const runConfirm = useMemo(
    () => singleFlight((submit: () => Promise<void>) => submit()),
    [],
  )
  const [guestName, setGuestName] = useState("")
  // Guardado já com máscara, que é o que o campo mostra. A validação e o envio
  // usam os dígitos.
  const [phone, setPhone] = useState(() =>
    defaultPhone ? maskPhone(defaultPhone) : "",
  )
  // Recusa do servidor que não tem a ver com o horário (limite de
  // agendamentos do telefone). Fica visível acima do Confirmar, além do toast,
  // e some quando o cliente troca o telefone.
  const [submitError, setSubmitError] = useState<string | null>(null)
  // O servidor recusou pelo limite do visitante: o aviso vem com o botão do
  // Google, no lugar da mensagem de erro comum.
  const [limitNeedsLogin, setLimitNeedsLogin] = useState(false)
  // Agendamentos futuros que este aparelho lembra (visitante). Só para avisar
  // cedo; quem decide é o servidor.
  const [deviceBookingCount, setDeviceBookingCount] = useState(0)
  // Horário que voltou do login, à espera da oferta do dia para conferir se
  // ainda está livre.
  const [restoredSlot, setRestoredSlot] =
    useState<BookingDraft["slot"]>(undefined)
  // Rola até o fluxo depois que a escolha restaurada já está na tela.
  const [scrollToFlow, setScrollToFlow] = useState(false)
  // Agendamento recém-criado: a tela de confirmação entra no lugar do
  // formulário até o cliente pedir outro agendamento.
  const [confirmed, setConfirmed] = useState<ConfirmedBooking | null>(null)

  const isGuest = !data?.user
  // Visitante confirmado (não só "sessão carregando").
  const isConfirmedGuest = sessionStatus === "unauthenticated"
  // Conta do barbeiro: nome e telefone opcionais (vazio = nome da conta, sem
  // telefone). Isto só muda a tela; quem decide é o servidor, pela role da
  // sessão, em createBooking.
  const isBarber = data?.user?.role === "BARBEIRO"
  const showNameField = isGuest || isBarber
  const phoneDigits = normalizePhone(phone)
  const isPhoneValid = isValidPhone(phoneDigits)
  // Barbeiro pode deixar vazio; preenchido, vale a mesma regra de todos.
  const isPhoneAccepted = isPhoneValid || (isBarber && phoneDigits === "")
  // Só acusa erro depois que o número parece completo, para não brigar com
  // quem ainda está digitando.
  const showPhoneError = phoneDigits.length >= 10 && !isPhoneValid

  const selectedServices = services.filter((service) =>
    selectedServiceIds.has(service.id),
  )
  // A mesma regra que o servidor usa ao criar o agendamento: os serviços que
  // "não somam tempo" só entram no preço quando há outro que soma.
  const { durationMinutes: totalDurationMinutes, totalPrice } =
    calculateBookingTotals(selectedServices)
  const selectedServicesLabel = selectedServices
    .map((service) => service.name)
    .join(" + ")
  // O agrupamento mede as sobras pelo menor serviço ativo que soma tempo: a
  // lista que chega aqui já é só a dos ativos.
  const shortestServiceMinutes = getGroupingThresholdMinutes(services)

  const loadBlockedDates = useCallback(() => {
    getBlockedDates()
      .then(setBlockedDates)
      .catch(() => setLoadError(true))
  }, [])

  useEffect(() => {
    loadBlockedDates()
  }, [loadBlockedDates])

  // Aviso cedo do limite do visitante: ao abrir o fluxo, se o aparelho já
  // tem agendamento futuro, o convite para entrar aparece antes de escolher.
  // Atualiza quando a lista do aparelho muda (agendou, cancelou, vinculou).
  useEffect(() => {
    if (!isConfirmedGuest) {
      setDeviceBookingCount(0)
      return
    }
    let active = true
    const refresh = () => {
      const tokens = readGuestTokens()
      if (tokens.length === 0) {
        setDeviceBookingCount(0)
        return
      }
      getGuestBookings(tokens)
        .then((bookings) => {
          if (active) setDeviceBookingCount(bookings?.length ?? 0)
        })
        .catch(() => {
          // Sem rede: sem aviso cedo; o servidor ainda decide no Confirmar.
        })
    }
    refresh()
    window.addEventListener(GUEST_BOOKINGS_CHANGED, refresh)
    return () => {
      active = false
      window.removeEventListener(GUEST_BOOKINGS_CHANGED, refresh)
    }
  }, [isConfirmedGuest])

  // Volta do login: restaura serviços, dia e horário guardados antes de sair.
  // Só se todos os serviços ainda estão no catálogo e o dia não passou; o
  // horário é conferido quando a oferta do dia carregar.
  useEffect(() => {
    const draft = takeBookingDraft()
    if (!draft) return
    const available = new Set(services.map((service) => service.id))
    if (!draft.serviceIds.every((id) => available.has(id))) return
    setSelectedServiceIds(new Set(draft.serviceIds))
    setShowBookingDetails(true)
    if (draft.dayKey && draft.dayKey >= getBarbershopTodayKey()) {
      setSelectedDay(calendarDayFromKey(draft.dayKey))
      setRestoredSlot(draft.slot)
    }
    setScrollToFlow(true)
    // Só na montagem: o rascunho é lido uma vez.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Os dias do calendário são datas de parede (ano/mês/dia). O que viaja para
  // o servidor é a chave "yyyy-MM-dd", e os instantes saem de
  // `barbershopDateTime`, no fuso da barbearia: um cliente com o celular em
  // outro fuso vê e marca os horários de São Paulo.
  const selectedDayKey = selectedDay ? calendarDayKey(selectedDay) : undefined

  /**
   * Pede a ocupação de uma janela. Uma resposta que chega depois de outro
   * pedido (cliques rápidos entre meses) é descartada pela guarda.
   */
  const loadWindow = useCallback(
    (range: OccupancyRange) => {
      const requestId = requestGuard.next()
      pendingRangeRef.current = range
      setPendingRange(range)
      setLoadError(false)
      getOccupancy(range)
        .then((loaded) => {
          if (!requestGuard.isLatest(requestId)) return
          pendingRangeRef.current = null
          setPendingRange(null)
          if (!loaded) {
            setLoadError(true)
            return
          }
          setWindows((current) =>
            [
              loaded,
              ...current.filter(
                (window) =>
                  window.from !== loaded.from || window.to !== loaded.to,
              ),
            ].slice(0, MAX_CACHED_WINDOWS),
          )
        })
        .catch(() => {
          if (!requestGuard.isLatest(requestId)) return
          pendingRangeRef.current = null
          setPendingRange(null)
          setLoadError(true)
        })
    },
    [requestGuard],
  )

  const isDayAvailableOrPending = (dayKey: string) =>
    findWindowForDay(windows, dayKey) !== null ||
    coversDay(pendingRangeRef.current, dayKey)

  // Dia fora das janelas carregadas (outro mês): busca a janela dele. Até a
  // resposta chegar, a tela mostra "carregando", nunca a ocupação de outro dia.
  // Com erro, para de tentar sozinho até o cliente pedir de novo.
  useEffect(() => {
    if (!selectedDayKey || loadError) return
    if (!isDayAvailableOrPending(selectedDayKey)) {
      loadWindow(windowForDay(selectedDayKey, getBarbershopTodayKey()))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedDayKey, windows, pendingRange, loadError])

  // Mês visível fora das janelas: busca antes do toque. O calendário avisa
  // também ao aparecer, e é isso que carrega a janela de hoje até +60 dias
  // antes do primeiro toque. Não atropela o dia escolhido que ainda está
  // carregando.
  const handleVisibleMonthChange = (monthStart: Date) => {
    if (!showBookingDetails || loadError) return
    if (selectedDayKey && !isDayAvailableOrPending(selectedDayKey)) return
    const todayKey = getBarbershopTodayKey()
    const firstKey = calendarDayKey(monthStart)
    const lastKey = calendarDayKey(endOfMonth(monthStart))
    if (lastKey < todayKey) return
    const startKey = firstKey < todayKey ? todayKey : firstKey
    if (isDayAvailableOrPending(startKey) && isDayAvailableOrPending(lastKey)) {
      return
    }
    loadWindow(windowForDay(startKey, todayKey))
  }

  /**
   * Descarta a ocupação guardada e busca de novo a janela do dia em uso (ou
   * a de hoje): depois de agendar e quando o servidor recusa porque o horário
   * deixou de estar livre.
   */
  const refreshOccupancy = (dayKey: string | undefined) => {
    const todayKey = getBarbershopTodayKey()
    requestGuard.cancel()
    pendingRangeRef.current = null
    setWindows([])
    loadWindow(windowForDay(dayKey ?? todayKey, todayKey))
  }

  const retryLoading = () => {
    setLoadError(false)
    if (blockedDates === null) loadBlockedDates()
    const todayKey = getBarbershopTodayKey()
    loadWindow(windowForDay(selectedDayKey ?? todayKey, todayKey))
  }

  // O dia só some do calendário quando nenhum barbeiro atende nele: dia
  // bloqueado, horário especial fechado ou a semana não abre, nessa ordem de
  // prioridade (`resolveDayHours`, a mesma do servidor). Um horário especial
  // aberto acende um dia em que a semana não abre. Se só um barbeiro não
  // atende, o dia continua e a seção dele avisa. "Hoje" é o de São Paulo; o
  // dia da semana sai da chave do dia, sem fuso.
  const isDateDisabled = (date: Date) =>
    isDayUnavailable({
      schedule,
      blockedDates: blockedDates ?? [],
      barbers,
      dayKey: calendarDayKey(date),
      todayKey: getBarbershopTodayKey(),
    })

  // Horários do dia escolhido, montados só com os dados DESTE dia
  // (`computeDayOffer`): sem eles, "carregando". Isso é só a oferta: a
  // validação que vale é a do servidor, em createBooking.
  const dayOffer = useMemo(() => {
    if (!selectedDayKey || totalDurationMinutes === 0) return null
    return computeDayOffer({
      dayKey: selectedDayKey,
      occupancy: findWindowForDay(windows, selectedDayKey),
      blockedDates,
      barbers,
      schedule,
      durationMinutes: totalDurationMinutes,
      shortestServiceMinutes,
      now: new Date(),
    })
  }, [
    selectedDayKey,
    windows,
    blockedDates,
    barbers,
    totalDurationMinutes,
    shortestServiceMinutes,
    schedule,
  ])
  const isLoadingSlots = dayOffer?.status === "loading"
  const barberSlots = dayOffer?.status === "ready" ? dayOffer.slots : []

  useEffect(() => {
    if (!scrollToFlow) return
    // Um quadro depois: o card de detalhes já entrou e a altura é a final.
    // O estado só desliga dentro do quadro; desligar antes cancelaria a
    // rolagem pela limpeza deste efeito.
    const frame = requestAnimationFrame(() => {
      flowRef.current?.scrollIntoView({ block: "start" })
      setScrollToFlow(false)
    })
    return () => cancelAnimationFrame(frame)
  }, [scrollToFlow])

  // Horário restaurado do login: só volta marcado se a oferta de agora ainda
  // tem ele. Senão, o cliente escolhe outro.
  useEffect(() => {
    if (!restoredSlot || dayOffer?.status !== "ready") return
    const stillOffered = dayOffer.slots.some(
      ({ barber, times }) =>
        barber.id === restoredSlot.barberId &&
        times.includes(restoredSlot.time),
    )
    if (stillOffered) {
      setSelectedSlot(restoredSlot)
    } else {
      toast.info("O horário escolhido não está mais livre. Escolha outro.")
    }
    setRestoredSlot(undefined)
  }, [restoredSlot, dayOffer])

  // Guarda a escolha atual antes de sair para o login com o Google.
  const saveDraftBeforeLogin = () => {
    saveBookingDraft({
      serviceIds: [...selectedServiceIds],
      dayKey: selectedDayKey,
      slot: selectedSlot,
    })
  }

  // Com um único barbeiro ativo não há escolha a fazer: os horários dele são os
  // horários da barbearia, sem título por barbeiro, e o barbeiro vai junto do
  // horário escolhido sem o cliente precisar saber quem é. Com mais de um, cada
  // um ganha a sua seção.
  const isSingleBarber = barbers.length === 1
  const hasAnySlot = barberSlots.some(({ times }) => times.length > 0)
  const selectedBarber = barbers.find(
    (barber) => barber.id === selectedSlot?.barberId,
  )

  const handleServiceToggle = (serviceId: string) => {
    setSelectedServiceIds((prev) => {
      const next = new Set(prev)
      if (next.has(serviceId)) {
        next.delete(serviceId)
      } else {
        next.add(serviceId)
      }
      return next
    })
    setShowBookingDetails(false)
    setSelectedDay(undefined)
    setSelectedSlot(undefined)
  }

  const handleDateSelect = (date: Date | undefined) => {
    setSelectedDay(date)
    setSelectedSlot(undefined)
    setRestoredSlot(undefined)
    setSubmitError(null)
  }

  // Escolher um horário em qualquer seção define também o barbeiro. Com um só
  // barbeiro a seção é uma só, então ele é selecionado automaticamente.
  const handleTimeSelect = (barberId: string, time: string) => {
    setSelectedSlot({ barberId, time })
    setRestoredSlot(undefined)
    setSubmitError(null)
  }

  const submitBooking = async () => {
    if (!selectedDayKey || !selectedSlot || selectedServices.length === 0)
      return
    if (isGuest && !guestName.trim()) {
      toast.error("Informe seu nome para agendar.")
      return
    }
    if (!isPhoneAccepted) {
      toast.error("Informe um telefone válido com DDD.")
      return
    }

    setSubmitError(null)
    setLimitNeedsLogin(false)
    setIsSubmitting(true)
    try {
      // Instante do horário escolhido em São Paulo, não no fuso do aparelho.
      const newDate = barbershopDateTime(selectedDayKey, selectedSlot.time)
      const result = await createBooking({
        serviceIds: selectedServices.map((service) => service.id),
        barberId: selectedSlot.barberId,
        date: newDate,
        phone: phoneDigits,
        ...(showNameField && { guestName: guestName.trim() }),
        // Links que o aparelho guarda, para o limite do visitante (o
        // barbeiro não tem limite).
        ...(!isBarber && { deviceTokens: readGuestTokens() }),
      })

      if (!result.success) {
        // O horário continua válido no limite de agendamentos: não adianta
        // desmarcá-lo e travar o Confirmar. O cliente cancela um agendamento
        // ou troca o telefone e tenta de novo com a mesma seleção.
        if ("code" in result && result.code === "BOOKING_LIMIT") {
          // Visitante: o aviso com o botão do Google, no lugar do erro.
          if ("suggestLogin" in result && result.suggestLogin) {
            setLimitNeedsLogin(true)
          } else {
            setSubmitError(result.message)
          }
          toast.error(result.message)
          return
        }
        // Horário que deixou de estar livre (alguém agendou antes, bloqueio):
        // a ocupação é recarregada e o cliente escolhe outro.
        const message =
          "code" in result && result.code === "SLOT_UNAVAILABLE"
            ? `${result.message} Os horários foram atualizados.`
            : result.message
        setSubmitError(message)
        toast.error(message)
        setSelectedSlot(undefined)
        refreshOccupancy(selectedDayKey)
        return
      }

      // Visitante: o aparelho lembra o link para o card "Seus agendamentos".
      // Quem tem login já vê o agendamento na conta.
      if (isGuest) rememberGuestToken(result.accessToken)
      setConfirmed({
        token: result.accessToken,
        date: newDate,
        durationMinutes: totalDurationMinutes,
        serviceNames: selectedServicesLabel,
        totalPrice,
        barberName: isSingleBarber ? undefined : selectedBarber?.name,
        clientName: isGuest
          ? guestName.trim()
          : isBarber
            ? guestName.trim() || (data?.user?.name ?? undefined)
            : (data?.user?.name ?? undefined),
      })
      setSelectedDay(undefined)
      setSelectedSlot(undefined)
      refreshOccupancy(undefined)
      toast.success("Reserva criada com sucesso!")
    } catch {
      // Rede caiu ou erro no servidor: mensagem na tela, não a tela de erro
      // do Next, e o botão volta a funcionar.
      const message =
        "Não foi possível agendar agora. Confira a internet e tente de novo."
      setSubmitError(message)
      toast.error(message)
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleConfirmClick = () => {
    void runConfirm(submitBooking)
  }

  if (confirmed) {
    return (
      <BookingConfirmation
        booking={confirmed}
        barbershop={barbershop}
        isGuest={isGuest}
        onNewBooking={() => setConfirmed(null)}
      />
    )
  }

  // Aviso cedo: visitante cujo aparelho já está no limite. Some quando a
  // recusa do servidor já mostrou o mesmo aviso lá embaixo.
  const showEarlyLoginNotice =
    isConfirmedGuest &&
    deviceBookingCount >= MAX_ACTIVE_BOOKINGS_GUEST &&
    !limitNeedsLogin

  return (
    <div ref={flowRef} className="scroll-mt-4 space-y-5">
      {inAppBrowser && <OpenInBrowserNotice platform={inAppBrowser.platform} />}

      {showEarlyLoginNotice && (
        <BookingLoginNotice onBeforeSignIn={saveDraftBeforeLogin} />
      )}

      {/* Sem altura máxima nem scroll próprio: a rolagem é só a da página. */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {services.map((service, index) => {
          const isSelected = selectedServiceIds.has(service.id)
          const isLast = index === services.length - 1
          return (
            <button
              key={service.id}
              type="button"
              aria-pressed={isSelected}
              onClick={() => handleServiceToggle(service.id)}
              className={cn(
                "relative flex flex-col items-center gap-2 rounded-xl border p-3 text-center transition-colors",
                isLast && lastServiceCardClassName(services.length),
                isSelected
                  ? "bg-card border-[var(--brand-gold)]"
                  : "bg-card border-[var(--brand-gold-border)] hover:border-[var(--brand-gold)]/50",
              )}
            >
              {isSelected && (
                <span className="absolute top-2 right-2 flex h-5 w-5 items-center justify-center rounded-full bg-[var(--brand-gold)] text-[var(--brand-moss)]">
                  <CheckIcon className="h-3 w-3" strokeWidth={3} />
                </span>
              )}
              <div className="relative h-14 w-14">
                <ServiceImage
                  src={service.imageUrl}
                  alt={service.name}
                  sizes="56px"
                  className="rounded-lg"
                />
              </div>
              <p className="text-xs font-semibold">{service.name}</p>
              <p className="text-xs font-bold text-[var(--brand-gold)]">
                {formatPrice(service.price)}
              </p>
            </button>
          )
        })}
      </div>

      {selectedServices.length > 0 && (
        <p className="text-muted-foreground text-sm">
          {selectedServicesLabel} = {formatDuration(totalDurationMinutes)}
        </p>
      )}

      {!showBookingDetails && (
        <Button
          className="w-full"
          disabled={selectedServices.length === 0}
          onClick={() => setShowBookingDetails(true)}
        >
          Continuar
        </Button>
      )}

      {selectedServices.length > 0 && showBookingDetails && (
        <Card>
          <CardContent className="space-y-5 p-5">
            <div>
              <h3 className="font-semibold">{selectedServicesLabel}</h3>
              <p className="text-muted-foreground text-sm">
                {formatDuration(totalDurationMinutes)}
              </p>
            </div>

            <BookingCalendar
              selected={selectedDay}
              onSelect={handleDateSelect}
              disabled={isDateDisabled}
              onVisibleMonthChange={handleVisibleMonthChange}
            />

            {selectedDay && loadError && (
              <div role="alert" className="space-y-2">
                <p className="text-destructive text-sm">
                  Não foi possível carregar os horários.
                </p>
                <Button variant="outline" size="sm" onClick={retryLoading}>
                  Tentar de novo
                </Button>
              </div>
            )}

            {selectedDay && isLoadingSlots && !loadError && (
              <p
                role="status"
                aria-live="polite"
                className="text-muted-foreground text-sm"
              >
                Carregando horários…
              </p>
            )}

            {selectedDay &&
              barberSlots.map(({ barber, isBlocked, times }) => (
                <div key={barber.id} className="space-y-3">
                  {!isSingleBarber && (
                    <h4 className="text-sm font-semibold">
                      Horário do {barber.name}
                    </h4>
                  )}

                  {times.length > 0 ? (
                    // Todos os horários à vista, quebrando linha: nada de
                    // faixa com rolagem lateral dentro da página.
                    <div className="grid grid-cols-4 gap-2 sm:grid-cols-6">
                      {times.map((time) => (
                        <Button
                          key={time}
                          variant={
                            selectedSlot?.barberId === barber.id &&
                            selectedSlot.time === time
                              ? "default"
                              : "outline"
                          }
                          className="rounded-full"
                          onClick={() => handleTimeSelect(barber.id, time)}
                        >
                          {time}
                        </Button>
                      ))}
                    </div>
                  ) : (
                    // Com um barbeiro só, o aviso geral logo abaixo já diz
                    // que não há horário; repetir aqui seria a mesma frase duas
                    // vezes.
                    !isSingleBarber && (
                      <p className="text-muted-foreground text-sm">
                        {isBlocked
                          ? `${barber.name} não atende nesse dia.`
                          : "Sem horários livres nessa data."}
                      </p>
                    )
                  )}
                </div>
              ))}

            {selectedDay &&
              dayOffer?.status === "ready" &&
              barbers.length > 0 &&
              !hasAnySlot && (
                <p className="text-muted-foreground text-sm">
                  Nenhum horário disponível para essa data.
                </p>
              )}

            {barbers.length === 0 && (
              <p className="text-muted-foreground text-sm">
                Nenhum barbeiro disponível no momento.
              </p>
            )}

            {selectedSlot && selectedDay && (
              <Card>
                <CardContent className="space-y-3 p-3">
                  <div className="flex items-center justify-between">
                    <h2 className="font-bold">{selectedServicesLabel}</h2>
                    <p className="text-sm font-bold">
                      {formatPrice(totalPrice)}
                    </p>
                  </div>

                  <div className="flex items-center justify-between">
                    <h2 className="text-muted-foreground text-sm">Data</h2>
                    <p className="text-sm">
                      {format(selectedDay, "d 'de' MMMM", { locale: ptBR })}
                    </p>
                  </div>

                  <div className="flex items-center justify-between">
                    <h2 className="text-muted-foreground text-sm">Horário</h2>
                    <p className="text-sm">{selectedSlot?.time}</p>
                  </div>

                  {!isSingleBarber && (
                    <div className="flex items-center justify-between">
                      <h2 className="text-muted-foreground text-sm">
                        Barbeiro
                      </h2>
                      <p className="text-sm">{selectedBarber?.name}</p>
                    </div>
                  )}

                  <div className="flex items-center justify-between">
                    <h2 className="text-muted-foreground text-sm">Barbearia</h2>
                    <p className="text-sm">{barbershop.name}</p>
                  </div>
                </CardContent>
              </Card>
            )}

            {selectedSlot && selectedDay && (
              <div className="space-y-3">
                {showNameField && (
                  <div className="space-y-1">
                    <Label htmlFor="guest-name">
                      {isBarber ? "Nome (opcional)" : "Nome"}
                    </Label>
                    <Input
                      id="guest-name"
                      placeholder={
                        isBarber
                          ? (data?.user?.name ?? "Nome do cliente")
                          : "Seu nome"
                      }
                      autoComplete="name"
                      value={guestName}
                      onChange={(e) => setGuestName(e.target.value)}
                    />
                  </div>
                )}
                {/* Obrigatório para todos, com ou sem login; opcional só
                    para a conta do barbeiro. */}
                <div className="space-y-1">
                  <Label htmlFor="booking-phone">
                    {isBarber
                      ? "Telefone (WhatsApp, opcional)"
                      : "Telefone (WhatsApp)"}
                  </Label>
                  <Input
                    id="booking-phone"
                    type="tel"
                    inputMode="tel"
                    autoComplete="tel-national"
                    placeholder="(11) 91234-5678"
                    required={!isBarber}
                    aria-invalid={showPhoneError || undefined}
                    aria-describedby={
                      showPhoneError ? "booking-phone-error" : undefined
                    }
                    value={phone}
                    onChange={(e) => {
                      setPhone(maskPhone(e.target.value))
                      setSubmitError(null)
                      setLimitNeedsLogin(false)
                    }}
                  />
                  {showPhoneError && (
                    <p
                      id="booking-phone-error"
                      className="text-destructive text-xs"
                    >
                      Confira o DDD e o número. Celular tem 9 dígitos e começa
                      com 9.
                    </p>
                  )}
                </div>
              </div>
            )}

            {submitError && (
              <p role="alert" className="text-destructive text-sm">
                {submitError}
              </p>
            )}

            {limitNeedsLogin && (
              <BookingLoginNotice onBeforeSignIn={saveDraftBeforeLogin} />
            )}

            <Button
              className="w-full"
              onClick={handleConfirmClick}
              aria-busy={isSubmitting || undefined}
              disabled={
                isSubmitting ||
                !selectedSlot ||
                !selectedDay ||
                (isGuest && !guestName.trim()) ||
                !isPhoneAccepted
              }
            >
              {isSubmitting ? "Agendando…" : "Confirmar"}
            </Button>
          </CardContent>
        </Card>
      )}
    </div>
  )
}

export default BookingFlow
