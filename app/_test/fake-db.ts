/**
 * Banco falso em memória para os testes das actions (`createBooking`,
 * `rescheduleBooking`, `saveTimeBlock`, `deleteTimeBlock`,
 * `saveSpecialHours`, `deleteSpecialHours`). Nada aqui fala com o Postgres: o banco é único e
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
  guestName?: string
  guestPhone?: string | null
  userId?: string | null
  /** Link privado (`Booking.accessToken`). */
  accessToken?: string | null
  /** Serviços do agendamento; sem isto, um Corte. */
  serviceIds?: string[]
  updatedAt?: Date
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

export interface FakeSpecialHours {
  id: string
  name: string
  /** Meia-noite UTC do dia, como a coluna `@db.Date` chega do Prisma. */
  startDate: Date
  endDate: Date
  closed: boolean
  openMinute: number | null
  closeMinute: number | null
  barberId: string | null
}

interface SpecialHoursWhere {
  id?: string | { not?: string }
  barberId?: string | null
  startDate?: { lte?: Date }
  endDate?: { gte?: Date }
  OR?: { barberId: string | null }[]
}

const matchesSpecialHours = (row: FakeSpecialHours, where: SpecialHoursWhere) =>
  (where.id === undefined ||
    (typeof where.id === "string"
      ? row.id === where.id
      : where.id.not === undefined || row.id !== where.id.not)) &&
  (where.barberId === undefined || row.barberId === where.barberId) &&
  (where.startDate?.lte === undefined ||
    row.startDate <= where.startDate.lte) &&
  (where.endDate?.gte === undefined || row.endDate >= where.endDate.gte) &&
  (where.OR === undefined ||
    where.OR.some((condition) => condition.barberId === row.barberId))

interface DateRange {
  gt?: Date
  gte?: Date
  lt?: Date
}

type UserIdFilter = string | null | { not?: string }

interface BookingWhere {
  barberId?: string
  date?: DateRange
  status?: string | { not?: string }
  id?: string | { not?: string }
  accessToken?: string | { in: string[] }
  userId?: UserIdFilter
  // `guestPhone: null` casa com NULL, como no Prisma.
  guestPhone?: string | null
  /** Filtro pela relação `user`: agendamento sem dono nunca casa. */
  user?: { role?: { not?: string } }
  OR?: BookingWhere[]
}

export interface FakeBlockedDate {
  id: string
  /** Meia-noite UTC do dia, como a coluna `@db.Date` chega do Prisma. */
  date: Date
  barberId: string | null
  reason: string | null
}

/**
 * Contagem de idas ao banco, dentro e fora da transação. Uma "rodada" é um
 * grupo de chamadas que começam juntas (Promise.all); chamadas em sequência
 * abrem rodadas novas. Cada chamada espera um tick, como uma ida de verdade.
 */
export const metrics = {
  calls: [] as string[],
  rounds: 0,
  roundsInTx: 0,
  transactions: 0,
  active: 0,
}

export const state = {
  bookings: [] as FakeBooking[],
  blockedDates: [] as FakeBlockedDate[],
  timeBlocks: [] as FakeTimeBlock[],
  specialHours: [] as FakeSpecialHours[],
  /** Horários especiais que só a transação enxerga (criados no meio do caminho). */
  specialHoursOnlyInTx: [] as FakeSpecialHours[],
  /** Bloqueios que só a transação enxerga (criados "no meio do caminho"). */
  timeBlocksOnlyInTx: [] as FakeTimeBlock[],
  services: [
    {
      id: "corte",
      name: "Corte",
      durationMinutes: 30,
      includedInOthers: false,
      price: 45,
    },
    {
      id: "progressiva",
      name: "Progressiva",
      durationMinutes: 60,
      includedInOthers: false,
      price: 70,
    },
  ],
  /** O que `barbershop.findFirst` devolve (nome, endereço, telefones). */
  barbershop: {
    name: "Nobre Barbearia",
    address: "Rua de Teste, 123",
    phone: [] as string[],
  },
  /** Nome de cada usuário, para `booking.user.name`. */
  users: {} as Record<string, string>,
  /** Role de cada usuário, para `booking.user.role`; sem entrada, CLIENTE. */
  userRoles: {} as Record<string, "CLIENTE" | "BARBEIRO">,
  log: [] as string[],
}

export const resetFakeDb = () => {
  state.bookings = []
  state.barbershop = {
    name: "Nobre Barbearia",
    address: "Rua de Teste, 123",
    phone: [],
  }
  state.users = {}
  state.userRoles = {}
  state.blockedDates = []
  metrics.calls = []
  metrics.rounds = 0
  metrics.roundsInTx = 0
  metrics.transactions = 0
  metrics.active = 0
  state.timeBlocks = []
  state.timeBlocksOnlyInTx = []
  state.specialHours = []
  state.specialHoursOnlyInTx = []
  state.log = []
}

const matchesStatus = (status: string, filter: BookingWhere["status"]) =>
  filter === undefined
    ? true
    : typeof filter === "string"
      ? status === filter
      : filter.not === undefined || status !== filter.not

/** `userId` como o Postgres: `not` não casa com NULL. */
const matchesUserId = (
  userId: string | null | undefined,
  filter: UserIdFilter | undefined,
) => {
  const value = userId ?? null
  if (filter === undefined) return true
  if (filter === null || typeof filter === "string") return value === filter
  return value !== null && (filter.not === undefined || value !== filter.not)
}

const matchesAccessToken = (
  token: string | null | undefined,
  filter: BookingWhere["accessToken"],
) =>
  filter === undefined
    ? true
    : typeof filter === "string"
      ? token === filter
      : token != null && filter.in.includes(token)

/** Como o Prisma: relação nula não casa com filtro da relação. */
const matchesUserRelation = (
  booking: FakeBooking,
  filter: NonNullable<BookingWhere["user"]>,
) => {
  if (!booking.userId) return false
  const role = state.userRoles[booking.userId] ?? "CLIENTE"
  return filter.role?.not === undefined || role !== filter.role.not
}

const matchesBooking = (
  booking: FakeBooking,
  where: BookingWhere = {},
): boolean =>
  (where.barberId === undefined || booking.barberId === where.barberId) &&
  matchesAccessToken(booking.accessToken, where.accessToken) &&
  matchesUserId(booking.userId, where.userId) &&
  (typeof where.id !== "string" || booking.id === where.id) &&
  (where.date?.gt === undefined || booking.date > where.date.gt) &&
  (where.date?.gte === undefined || booking.date >= where.date.gte) &&
  (where.date?.lt === undefined || booking.date < where.date.lt) &&
  matchesStatus(booking.status, where.status) &&
  (typeof where.id !== "object" ||
    where.id.not === undefined ||
    booking.id !== where.id.not) &&
  (where.guestPhone === undefined ||
    (booking.guestPhone ?? null) === where.guestPhone) &&
  (where.user === undefined || matchesUserRelation(booking, where.user)) &&
  (where.OR === undefined ||
    where.OR.some((condition) => matchesBooking(booking, condition)))

/**
 * A linha com as relações que as consultas por token leem (`user`, `barber`,
 * `services`) e os campos opcionais como o banco devolve (`null`).
 */
const withRelations = (booking: FakeBooking) => ({
  ...booking,
  userId: booking.userId ?? null,
  accessToken: booking.accessToken ?? null,
  guestName: booking.guestName ?? null,
  guestPhone: booking.guestPhone ?? null,
  updatedAt: booking.updatedAt ?? booking.date,
  user: booking.userId
    ? {
        name: state.users[booking.userId] ?? "Usuário",
        role: state.userRoles[booking.userId] ?? "CLIENTE",
      }
    : null,
  barber: { name: BARBER_NAMES[booking.barberId] ?? "?" },
  services: (booking.serviceIds ?? ["corte"]).map((id) => ({
    service: state.services.find((service) => service.id === id) ?? {
      id,
      name: id,
      durationMinutes: 30,
      includedInOthers: false,
      price: 0,
    },
  })),
})

const BARBER_NAMES: Record<string, string> = { luiz: "Luiz", th: "TH" }

let nextTimeBlockId = 1
let nextSpecialHoursId = 1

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
          ? { id: where.id, active: true, name: BARBER_NAMES[where.id] }
          : null,
    },
    blockedDate: {
      findMany: async ({
        where,
      }: {
        where?: {
          date?: Date | { gte?: Date; lte?: Date }
          OR?: { barberId: string | null }[]
        }
      } = {}) =>
        state.blockedDates.filter((blocked) => {
          const date = where?.date
          const matchesDate =
            date === undefined
              ? true
              : date instanceof Date
                ? blocked.date.getTime() === date.getTime()
                : (date.gte === undefined || blocked.date >= date.gte) &&
                  (date.lte === undefined || blocked.date <= date.lte)
          return (
            matchesDate &&
            (where?.OR === undefined ||
              where.OR.some((c) => c.barberId === blocked.barberId))
          )
        }),
    },
    specialHours: {
      findMany: async ({
        where = {},
        select,
        take,
      }: {
        where?: SpecialHoursWhere
        select?: Record<string, unknown>
        take?: number
      } = {}) => {
        log("specialHours.findMany")
        const rows = inTx
          ? [...state.specialHours, ...state.specialHoursOnlyInTx]
          : state.specialHours
        const found = rows
          .filter((row) => matchesSpecialHours(row, where))
          .sort((a, b) => a.startDate.getTime() - b.startDate.getTime())
          .map((row) => pick(row, select))
        return take === undefined ? found : found.slice(0, take)
      },
      findUnique: async ({ where }: { where: { id: string } }) => {
        const row = state.specialHours.find((rule) => rule.id === where.id)
        return row ? { ...row } : null
      },
      create: async ({ data }: { data: Omit<FakeSpecialHours, "id"> }) => {
        log("specialHours.create")
        const row = { id: `sh${nextSpecialHoursId++}`, ...data }
        state.specialHours.push(row)
        return row
      },
      update: async ({
        where,
        data,
      }: {
        where: { id: string }
        data: Partial<FakeSpecialHours>
      }) => {
        log("specialHours.update")
        const row = state.specialHours.find((rule) => rule.id === where.id)
        if (!row) throw new Error("not found")
        Object.assign(row, data)
        return row
      },
      deleteMany: async ({ where }: { where: { id: string } }) => {
        log("specialHours.deleteMany")
        const before = state.specialHours.length
        state.specialHours = state.specialHours.filter(
          (rule) => rule.id !== where.id,
        )
        return { count: before - state.specialHours.length }
      },
    },
    barbershop: {
      findFirst: async () => ({
        ...state.barbershop,
        phone: [...state.barbershop.phone],
      }),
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
      findUnique: async ({ where }: { where: { id: string } }) => {
        const row = state.timeBlocks.find((block) => block.id === where.id)
        return row ? { ...row } : null
      },
      create: async ({ data }: { data: Omit<FakeTimeBlock, "id"> }) => {
        log("timeBlock.create")
        const row = { id: `tb${nextTimeBlockId++}`, ...data }
        state.timeBlocks.push(row)
        return row
      },
      update: async ({
        where,
        data,
      }: {
        where: { id: string }
        data: Partial<FakeTimeBlock>
      }) => {
        log("timeBlock.update")
        const row = state.timeBlocks.find((block) => block.id === where.id)
        if (!row) throw new Error("not found")
        Object.assign(row, data)
        return row
      },
      deleteMany: async ({ where }: { where: { id: string } }) => {
        const before = state.timeBlocks.length
        state.timeBlocks = state.timeBlocks.filter(
          (block) => block.id !== where.id,
        )
        return { count: before - state.timeBlocks.length }
      },
    },
    booking: {
      findMany: async ({
        where,
        include,
        select,
      }: {
        where?: BookingWhere
        include?: object
        select?: Record<string, unknown>
      } = {}) => {
        log("booking.findMany")
        return state.bookings
          .filter((booking) => matchesBooking(booking, where))
          .sort((a, b) => a.date.getTime() - b.date.getTime())
          .map((booking) => ({
            ...(select ? pick(withRelations(booking), select) : booking),
            // O que o aviso de colisão lê com `include`.
            ...(include && {
              guestName: booking.guestName ?? null,
              guestPhone: booking.guestPhone ?? null,
              user: null,
              barber: { name: BARBER_NAMES[booking.barberId] ?? "?" },
              services: [{ service: { name: "Corte" } }],
            }),
          }))
      },
      findUnique: async ({
        where,
        select,
      }: {
        where: { id?: string; accessToken?: string }
        select?: Record<string, unknown>
      }) => {
        log("booking.findUnique")
        const booking = state.bookings.find((b) =>
          where.accessToken !== undefined
            ? b.accessToken === where.accessToken
            : b.id === where.id,
        )
        if (!booking) return null
        return select ? pick(withRelations(booking), select) : { ...booking }
      },
      count: async ({ where }: { where?: BookingWhere } = {}) =>
        state.bookings.filter((booking) => matchesBooking(booking, where))
          .length,
      create: async ({
        data,
      }: {
        data: Omit<FakeBooking, "id" | "status" | "serviceIds"> & {
          services?: { create: { serviceId: string }[] }
        }
      }) => {
        log("booking.create")
        if (
          data.accessToken &&
          state.bookings.some((b) => b.accessToken === data.accessToken)
        ) {
          // O índice único `Booking_accessToken_key`.
          throw new Error("Unique constraint failed on accessToken")
        }
        const booking: FakeBooking = {
          id: `b${state.bookings.length + 1}`,
          status: "CONFIRMADO",
          barberId: data.barberId,
          date: data.date,
          durationMinutes: data.durationMinutes,
          guestName: data.guestName,
          guestPhone: data.guestPhone,
          userId: data.userId,
          accessToken: data.accessToken,
          serviceIds: data.services?.create.map((s) => s.serviceId),
        }
        state.bookings.push(booking)
        return booking
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: BookingWhere
        data: Partial<FakeBooking>
      }) => {
        log("booking.updateMany")
        const rows = state.bookings.filter((b) => matchesBooking(b, where))
        for (const row of rows) Object.assign(row, data)
        return { count: rows.length }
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
      log(
        sql.includes("hashtext(?::text)")
          ? "lock:barber-day"
          : sql.includes("special-hours")
            ? "lock:special-hours"
            : "lock:other",
      )
      return 0
    },
  }
}

/** Envolve cada método de modelo para contar idas e rodadas. */
const withMetrics = <T extends Record<string, unknown>>(
  client: T,
  inTx: boolean,
): T => {
  const wrapped: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(client)) {
    if (typeof value === "function") {
      wrapped[key] = counted(key, inTx, value as Fn)
    } else if (value && typeof value === "object") {
      wrapped[key] = Object.fromEntries(
        Object.entries(value).map(([method, fn]) => [
          method,
          typeof fn === "function"
            ? counted(`${key}.${method}`, inTx, fn as Fn)
            : fn,
        ]),
      )
    } else {
      wrapped[key] = value
    }
  }
  return wrapped as T
}

type Fn = (...args: unknown[]) => Promise<unknown>

const counted =
  (name: string, inTx: boolean, fn: Fn): Fn =>
  async (...args) => {
    if (metrics.active === 0) {
      if (inTx) metrics.roundsInTx += 1
      else metrics.rounds += 1
    }
    metrics.active += 1
    metrics.calls.push(inTx ? `tx:${name}` : name)
    try {
      await new Promise((resolve) => setTimeout(resolve, 0))
      return await fn(...args)
    } finally {
      metrics.active -= 1
    }
  }

const tx = withMetrics(makeClient(true), true)

export const fakeDb = {
  ...withMetrics(makeClient(false), false),
  $transaction: async <T>(callback: (client: typeof tx) => Promise<T>) => {
    // BEGIN e COMMIT; as idas de dentro são contadas pelo `tx`.
    metrics.transactions += 1
    return callback(tx)
  },
}
