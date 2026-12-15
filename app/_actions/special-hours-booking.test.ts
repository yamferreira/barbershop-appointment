import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest"
import {
  resetFakeDb,
  state,
  type FakeBooking,
  type FakeSpecialHours,
} from "../_test/fake-db"
import { dayKeyToDateOnly } from "../_lib/date-only"
import { barbershopDateTime } from "../_lib/timezone"

// O horário especial no `createBooking` (cliente) e no `rescheduleBooking`
// (admin), de ponta a ponta com o banco falso em memória: nada aqui toca o
// Postgres. Roda nos dois fusos (`npm test`).

const { requireBarbeiro } = vi.hoisted(() => ({
  requireBarbeiro: vi.fn(async () => ({ user: { role: "BARBEIRO" } })),
}))

vi.mock("server-only", () => ({}))
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }))
vi.mock("../_lib/prisma", async () => ({
  db: (await import("../_test/fake-db")).fakeDb,
}))
vi.mock("@/app/_lib/prisma", async () => ({
  db: (await import("../_test/fake-db")).fakeDb,
}))
vi.mock("../_lib/auth-config", () => ({ auth: vi.fn(async () => null) }))
vi.mock("@/app/_lib/auth-config", () => ({ auth: vi.fn(async () => null) }))
vi.mock("@/app/_lib/auth", () => ({ requireBarbeiro }))

const { createBooking } = await import("./create-booking")
const { rescheduleBooking } = await import("../admin/agendamentos/actions")

// "Agora": segunda, 07/12/2026, 09:00 em São Paulo. Só o `Date` é falso.
beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(new Date("2026-12-07T12:00:00.000Z"))
})
afterAll(() => {
  vi.useRealTimers()
})

const special = (
  extra: Partial<FakeSpecialHours> & { start: string; end?: string },
): FakeSpecialHours => {
  const { start, end, ...rest } = extra
  return {
    id: `sh-${start}`,
    name: "Especial",
    startDate: dayKeyToDateOnly(start),
    endDate: dayKeyToDateOnly(end ?? start),
    closed: false,
    openMinute: 9 * 60,
    closeMinute: 22 * 60,
    barberId: null,
    ...rest,
  }
}

/** Dezembro estendido: dom 20 a qui 24/12, das 9:00 às 22:00. */
const DECEMBER = special({ start: "2026-12-20", end: "2026-12-24" })
/** Natal fechado (sexta, dia útil). */
const CHRISTMAS = special({
  start: "2026-12-25",
  closed: true,
  openMinute: null,
  closeMinute: null,
})
/** Domingo 27/12 aberto das 10:00 às 14:00. */
const SUNDAY = special({
  start: "2026-12-27",
  openMinute: 10 * 60,
  closeMinute: 14 * 60,
})

// Um telefone por tentativa: aqui o assunto é o horário, não o limite de
// agendamentos do visitante.
let phoneSeq = 0
const book = (day: string, time: string, barberId = "luiz") =>
  createBooking({
    serviceIds: ["corte"],
    barberId,
    date: barbershopDateTime(day, time),
    guestName: "Cliente Teste",
    phone: `119${String(10_000_000 + ++phoneSeq)}`,
  })

beforeEach(() => {
  resetFakeDb()
  requireBarbeiro.mockClear()
  state.specialHours = [DECEMBER, CHRISTMAS, SUNDAY]
})

describe("createBooking com horário especial", () => {
  it("domingo aberto pelo especial aceita dentro do horário dele", async () => {
    expect(await book("2026-12-27", "10:00")).toMatchObject({ success: true })
    expect(await book("2026-12-27", "13:30")).toMatchObject({ success: true })
  })

  it("domingo aberto recusa fora do horário dele (antes e depois)", async () => {
    const before = await book("2026-12-27", "09:30")
    expect(before).toMatchObject({ success: false, code: "SLOT_UNAVAILABLE" })
    if (!before.success) expect(before.message).toMatch(/abre às 10:00/)

    const after = await book("2026-12-27", "13:45")
    expect(after).toMatchObject({ success: false, code: "SLOT_UNAVAILABLE" })
    if (!after.success) expect(after.message).toMatch(/fechamento \(14:00\)/)
    expect(state.bookings).toHaveLength(0)
  })

  it("domingo sem especial continua fechado", async () => {
    const result = await book("2026-12-13", "10:00")
    expect(result).toMatchObject({ success: false })
    if (!result.success) expect(result.message).toMatch(/não abre nesse dia/)
  })

  it("20 a 24/12 aceita até 22:00, inclusive no primeiro e no último dia", async () => {
    expect(await book("2026-12-20", "21:30")).toMatchObject({ success: true })
    expect(await book("2026-12-24", "21:30")).toMatchObject({ success: true })
    // Termina 22:30: passa do fechamento.
    const late = await book("2026-12-22", "22:00")
    expect(late).toMatchObject({ success: false })
  })

  it("a véspera (19/12) e o dia seguinte (26/12) fecham às 20:00", async () => {
    expect((await book("2026-12-19", "20:30")).success).toBe(false)
    expect((await book("2026-12-26", "20:30")).success).toBe(false)
    expect((await book("2026-12-26", "19:30")).success).toBe(true)
  })

  it("dia fechado pelo especial recusa qualquer horário", async () => {
    const result = await book("2026-12-25", "10:00")
    expect(result).toMatchObject({ success: false, code: "SLOT_UNAVAILABLE" })
    if (!result.success) {
      expect(result.message).toMatch(/não abre nesse dia/)
      // O nome do especial é do barbeiro: não vai para o cliente.
      expect(result.message).not.toMatch(/Especial/)
    }
    expect(state.bookings).toHaveLength(0)
  })

  it("dia bloqueado vence o especial aberto", async () => {
    state.blockedDates = [
      {
        id: "bd1",
        date: dayKeyToDateOnly("2026-12-27"),
        barberId: null,
        reason: "Viagem",
      },
    ]
    expect(await book("2026-12-27", "10:00")).toEqual({
      success: false,
      code: "SLOT_UNAVAILABLE",
      message: "Dia indisponível",
    })
  })

  it("bloqueio de horário, conflito e grade seguem valendo dentro do especial", async () => {
    state.timeBlocks = [
      {
        id: "tb",
        name: "Almoço",
        startMinute: 12 * 60,
        endMinute: 13 * 60,
        date: null,
        weekdays: [0],
        validFrom: null,
        validUntil: null,
        active: true,
        barberId: null,
      },
    ]
    expect((await book("2026-12-27", "12:00")).success).toBe(false)
    expect((await book("2026-12-27", "11:00")).success).toBe(true)
    // Mesmo barbeiro, mesmo horário: conflito.
    expect((await book("2026-12-27", "11:00")).success).toBe(false)
    // Fora do múltiplo de 5.
    expect((await book("2026-12-27", "11:32")).success).toBe(false)
  })

  it("especial só de um barbeiro não muda o outro", async () => {
    state.specialHours = [{ ...SUNDAY, barberId: "th" }]
    expect((await book("2026-12-27", "10:00", "luiz")).success).toBe(false)
    expect((await book("2026-12-27", "10:00", "th")).success).toBe(true)
  })

  it("especial do barbeiro (fechado) vence o da barbearia (aberto) no mesmo dia", async () => {
    state.specialHours = [
      DECEMBER,
      special({
        id: "luiz-off",
        start: "2026-12-22",
        barberId: "luiz",
        closed: true,
        openMinute: null,
        closeMinute: null,
      }),
    ]
    expect((await book("2026-12-22", "10:00", "luiz")).success).toBe(false)
    expect((await book("2026-12-22", "21:00", "th")).success).toBe(true)
  })

  it("confere de novo dentro da transação: especial fechado que aparece no meio do caminho", async () => {
    state.specialHoursOnlyInTx = [
      special({
        id: "late",
        start: "2026-12-21",
        barberId: "luiz",
        closed: true,
        openMinute: null,
        closeMinute: null,
      }),
    ]
    const result = await book("2026-12-21", "10:00")
    expect(result).toMatchObject({ success: false, code: "SLOT_UNAVAILABLE" })
    expect(state.bookings).toHaveLength(0)
  })
})

describe("rescheduleBooking (admin) com horário especial", () => {
  const existing = (): FakeBooking => ({
    id: "b1",
    barberId: "luiz",
    date: barbershopDateTime("2026-12-18", "10:00"),
    durationMinutes: 30,
    status: "CONFIRMADO",
    guestName: "Cliente b1",
    guestPhone: "11912345678",
  })

  beforeEach(() => {
    state.bookings = [existing()]
  })

  it("remarca para o domingo aberto, dentro do horário", async () => {
    expect(await rescheduleBooking("b1", "2026-12-27", "11:00")).toEqual({
      success: true,
    })
    expect(state.bookings[0].date).toEqual(
      barbershopDateTime("2026-12-27", "11:00"),
    )
    expect(requireBarbeiro).toHaveBeenCalled()
  })

  it("recusa fora do horário do especial, mesmo com confirmação", async () => {
    const result = await rescheduleBooking("b1", "2026-12-27", "14:00", true)
    expect(result).toMatchObject({ success: false })
    if (!result.success && !result.needsConfirmation) {
      expect(result.message).toMatch(/fechamento \(14:00\)/)
    }
    expect(state.bookings[0].date).toEqual(existing().date)
  })

  it("recusa no dia fechado pelo especial", async () => {
    const result = await rescheduleBooking("b1", "2026-12-25", "10:00", true)
    expect(result).toMatchObject({ success: false })
    expect(state.bookings[0].date).toEqual(existing().date)
  })

  it("aceita 21:00 em 24/12 (estendido) e recusa em 26/12", async () => {
    expect((await rescheduleBooking("b1", "2026-12-26", "21:00")).success).toBe(
      false,
    )
    expect((await rescheduleBooking("b1", "2026-12-24", "21:00")).success).toBe(
      true,
    )
  })
})
