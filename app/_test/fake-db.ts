/**
 * Banco falso em memória para os testes das actions (`createBooking`,
 * `rescheduleBooking`). Nada aqui fala com o Postgres: o banco é único e
 * compartilhado com o site no ar, e os testes não podem gravar nele.
 *
 * Implementa só as consultas que essas actions fazem, com os filtros que elas
 * usam. `$transaction` entrega um `tx` separado, que registra a ordem das
 * chamadas (`log`): é assim que os testes conferem que a leitura dos
 * bloqueios acontece dentro da transação, depois da trava.
 */

export interface FakeBooking {
  id: string
  barberId: string
  date: Date
  durationMinutes: number
  status: "CONFIRMADO" | "CONCLUIDO" | "CANCELADO"
}

export interface FakeTimeBlock {
  id: string
  name: string
  startMinute: number
  endMinute: number
  date: Date | null
  weekdays: number[]
  validFrom: Date | null
  validUntil: Date | null
  active: boolean
  barberId: string | null
}

interface DateRange {
  gte?: Date
  lt?: Date
}

interface BookingWhere {
  barberId?: string
  date?: DateRange
  status?: { not?: string }
  id?: { not?: string }
}

export const state = {
  bookings: [] as FakeBooking[],
  timeBlocks: [] as FakeTimeBlock[],
  /** Bloqueios que só a transação enxerga (criados "no meio do caminho"). */
  timeBlocksOnlyInTx: [] as FakeTimeBlock[],
  services: [
    {
      id: "corte",
      durationMinutes: 30,
      includedInOthers: false,
      price: 45,
    },
    {
      id: "progressiva",
      durationMinutes: 60,
      includedInOthers: false,
      price: 70,
    },
  ],
  log: [] as string[],
}

export const resetFakeDb = () => {
  state.bookings = []
  state.timeBlocks = []
  state.timeBlocksOnlyInTx = []
  state.log = []
}

const matchesBooking = (booking: FakeBooking, where: BookingWhere = {}) =>
  (where.barberId === undefined || booking.barberId === where.barberId) &&
  (where.date?.gte === undefined || booking.date >= where.date.gte) &&
  (where.date?.lt === undefined || booking.date < where.date.lt) &&
  (where.status?.not === undefined || booking.status !== where.status.not) &&
  (where.id?.not === undefined || booking.id !== where.id.not)

const pick = <T extends object>(row: T, select?: Record<string, unknown>) => {
  if (!select) return { ...row }
  return Object.fromEntries(
    Object.keys(select)
      .filter((key) => key in row)
      .map((key) => [key, row[key as keyof T]]),
  )
}

const makeClient = (inTx: boolean) => {
  const log = (what: string) => {
    if (inTx) state.log.push(what)
  }
  return {
    barber: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        ["luiz", "th"].includes(where.id)
          ? { id: where.id, active: true }
          : null,
    },
    blockedDate: {
      findMany: async () => [],
    },
    barbershop: {
      findFirst: async () => ({ phone: [] }),
    },
    barbershopService: {
      findMany: async ({ where }: { where: { id: { in: string[] } } }) =>
        state.services.filter((service) => where.id.in.includes(service.id)),
    },
    businessHours: {
      // Vazio: vale o horário padrão (seg a sáb, 9:00 às 20:00).
      findMany: async () => [],
    },
    scheduleSettings: {
      findUnique: async () => null,
    },
    timeBlock: {
      // O filtro de dia, barbeiro e validade é da regra pura, depois desta
      // leitura; aqui só `active`, como o banco faria.
      findMany: async ({
        select,
      }: { select?: Record<string, unknown> } = {}) => {
        log("timeBlock.findMany")
        const rows = inTx
          ? [...state.timeBlocks, ...state.timeBlocksOnlyInTx]
          : state.timeBlocks
        return rows.filter((row) => row.active).map((row) => pick(row, select))
      },
    },
    booking: {
      findMany: async ({ where }: { where?: BookingWhere } = {}) => {
        log("booking.findMany")
        return state.bookings
          .filter((booking) => matchesBooking(booking, where))
          .map((booking) => ({ ...booking }))
      },
      findUnique: async ({ where }: { where: { id: string } }) => {
        const booking = state.bookings.find((b) => b.id === where.id)
        return booking ? { ...booking } : null
      },
      count: async () => 0,
      create: async ({
        data,
      }: {
        data: Omit<FakeBooking, "id" | "status">
      }) => {
        log("booking.create")
        const booking: FakeBooking = {
          id: `b${state.bookings.length + 1}`,
          status: "CONFIRMADO",
          barberId: data.barberId,
          date: data.date,
          durationMinutes: data.durationMinutes,
        }
        state.bookings.push(booking)
        return booking
      },
      update: async ({
        where,
        data,
      }: {
        where: { id: string }
        data: Partial<FakeBooking>
      }) => {
        log("booking.update")
        const booking = state.bookings.find((b) => b.id === where.id)
        if (!booking) throw new Error("not found")
        Object.assign(booking, data)
        return booking
      },
    },
    $executeRaw: async (strings: TemplateStringsArray) => {
      const sql = strings.join("?")
      log(sql.includes("hashtext(?::text)") ? "lock:barber-day" : "lock:other")
      return 0
    },
  }
}

const tx = makeClient(true)

export const fakeDb = {
  ...makeClient(false),
  $transaction: async <T>(callback: (client: typeof tx) => Promise<T>) =>
    callback(tx),
}
