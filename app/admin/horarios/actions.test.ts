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
} from "@/app/_test/fake-db"
import { dayKeyToDateOnly } from "@/app/_lib/date-only"
import { barbershopDateTime } from "@/app/_lib/timezone"

// `saveSpecialHours` e `deleteSpecialHours` com o banco falso em memória:
// nada aqui toca o Postgres. Roda nos dois fusos (`npm test`).

const { requireBarbeiro } = vi.hoisted(() => ({
  requireBarbeiro: vi.fn(async () => ({ user: { role: "BARBEIRO" } })),
}))

vi.mock("server-only", () => ({}))
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }))
vi.mock("@/app/_lib/auth", () => ({ requireBarbeiro }))
vi.mock("@/app/_lib/prisma", async () => ({
  db: (await import("@/app/_test/fake-db")).fakeDb,
}))

const { saveSpecialHours, deleteSpecialHours, saveSchedule } = await import(
  "./actions"
)

// "Agora": segunda, 07/12/2026, 09:00 em São Paulo. Só o `Date` é falso.
beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(new Date("2026-12-07T12:00:00.000Z"))
})
afterAll(() => {
  vi.useRealTimers()
})

const at = (
  id: string,
  day: string,
  time: string,
  extra: Partial<FakeBooking> = {},
): FakeBooking => ({
  id,
  barberId: "luiz",
  date: barbershopDateTime(day, time),
  durationMinutes: 30,
  status: "CONFIRMADO",
  guestName: `Cliente ${id}`,
  guestPhone: "11912345678",
  ...extra,
})

/** Dezembro estendido, como a tela manda. */
const decemberInput = (extra: Record<string, unknown> = {}) => ({
  name: "Dezembro",
  startDate: "2026-12-20",
  endDate: "2026-12-24",
  kind: "open",
  openMinute: 9 * 60,
  closeMinute: 22 * 60,
  barberId: null,
  ...extra,
})

const closedInput = (day: string, extra: Record<string, unknown> = {}) => ({
  name: "Fechado",
  startDate: day,
  endDate: null,
  kind: "closed",
  openMinute: null,
  closeMinute: null,
  barberId: null,
  ...extra,
})

const stored = (
  extra: Partial<FakeSpecialHours> & { start: string; end?: string },
): FakeSpecialHours => {
  const { start, end, ...rest } = extra
  return {
    id: `sh-${start}`,
    name: "Existente",
    startDate: dayKeyToDateOnly(start),
    endDate: dayKeyToDateOnly(end ?? start),
    closed: false,
    openMinute: 9 * 60,
    closeMinute: 22 * 60,
    barberId: null,
    ...rest,
  }
}

const statuses = () => state.bookings.map((b) => `${b.id}:${b.status}`)

beforeEach(() => {
  resetFakeDb()
  requireBarbeiro.mockClear()
  requireBarbeiro.mockImplementation(async () => ({
    user: { role: "BARBEIRO" },
  }))
})

describe("saveSpecialHours: criar", () => {
  it("grava o período, as datas como dia e o horário", async () => {
    expect(await saveSpecialHours(decemberInput())).toEqual({ success: true })
    expect(state.specialHours).toHaveLength(1)
    expect(state.specialHours[0]).toMatchObject({
      name: "Dezembro",
      startDate: new Date("2026-12-20T00:00:00.000Z"),
      endDate: new Date("2026-12-24T00:00:00.000Z"),
      closed: false,
      openMinute: 540,
      closeMinute: 1320,
      barberId: null,
    })
    expect(requireBarbeiro).toHaveBeenCalled()
  })

  it("sem data final, vale um dia só; fechado grava sem horário", async () => {
    expect(
      await saveSpecialHours(
        closedInput("2026-12-25", { openMinute: 540, closeMinute: 600 }),
      ),
    ).toEqual({ success: true })
    expect(state.specialHours[0]).toMatchObject({
      startDate: new Date("2026-12-25T00:00:00.000Z"),
      endDate: new Date("2026-12-25T00:00:00.000Z"),
      closed: true,
      openMinute: null,
      closeMinute: null,
    })
  })

  it("sem barbeiro logado, não grava nada", async () => {
    requireBarbeiro.mockImplementation(async () => {
      throw new Error("NEXT_REDIRECT")
    })
    await expect(saveSpecialHours(decemberInput())).rejects.toThrow()
    await expect(deleteSpecialHours("x")).rejects.toThrow()
    expect(state.specialHours).toHaveLength(0)
  })

  it.each([
    [
      { endDate: "2026-12-19" },
      "A data final precisa ser igual ou depois da inicial.",
    ],
    [{ openMinute: 600, closeMinute: 600 }, "O fechamento precisa ser depois"],
    [{ openMinute: null }, "Escolha o horário de abertura e de fechamento."],
    [{ startDate: "2026-13-01" }, "Data inválida."],
    [{ name: "   " }, "Dê um nome"],
    [{ openMinute: 542 }, "Horário especial inválido"],
    [{ closeMinute: 1445 }, "Horário especial inválido"],
  ])("recusa entrada inválida %j", async (extra, message) => {
    const result = await saveSpecialHours(decemberInput(extra))
    expect(result).toMatchObject({ success: false, needsConfirmation: false })
    if (!result.success && !result.needsConfirmation) {
      expect(result.message).toContain(message)
    }
    expect(state.specialHours).toHaveLength(0)
  })

  it("recusa criar um período que já passou", async () => {
    const result = await saveSpecialHours(
      decemberInput({ startDate: "2026-12-01", endDate: "2026-12-06" }),
    )
    expect(result).toMatchObject({
      success: false,
      message: "Esse período já passou. Escolha datas futuras.",
    })
  })

  it("barbeiro inexistente é recusado", async () => {
    const result = await saveSpecialHours(decemberInput({ barberId: "x" }))
    expect(result).toMatchObject({ message: "Barbeiro não encontrado." })
  })
})

describe("saveSpecialHours: sobreposição no mesmo escopo", () => {
  beforeEach(() => {
    state.specialHours = [
      stored({
        id: "natal",
        name: "Natal",
        start: "2026-12-24",
        end: "2026-12-26",
      }),
    ]
  })

  it("recusa com mensagem clara, sem gravar", async () => {
    const result = await saveSpecialHours(decemberInput())
    expect(result).toEqual({
      success: false,
      needsConfirmation: false,
      message:
        'Já existe um horário especial para a barbearia inteira com dias em comum: "Natal" (24/12/2026 a 26/12/2026). Ajuste as datas ou edite o que já existe.',
    })
    expect(state.specialHours).toHaveLength(1)
  })

  it("encostar não é sobrepor (termina 23, o outro começa 24)", async () => {
    expect(
      await saveSpecialHours(decemberInput({ endDate: "2026-12-23" })),
    ).toEqual({ success: true })
  })

  it("outro escopo pode (o do barbeiro vence no dia, sem ambiguidade)", async () => {
    expect(await saveSpecialHours(decemberInput({ barberId: "luiz" }))).toEqual(
      { success: true },
    )
    // Mas dois do mesmo barbeiro, não.
    const again = await saveSpecialHours(
      decemberInput({ barberId: "luiz", startDate: "2026-12-22" }),
    )
    expect(again).toMatchObject({ success: false })
    if (!again.success && !again.needsConfirmation) {
      expect(again.message).toMatch(/para Luiz com dias em comum: "Dezembro"/)
    }
  })

  it("editar o próprio período não conta como sobreposição", async () => {
    const result = await saveSpecialHours({
      ...decemberInput({ id: "natal", name: "Natal estendido" }),
      startDate: "2026-12-24",
      endDate: "2026-12-27",
    })
    expect(result).toEqual({ success: true })
    expect(state.specialHours).toHaveLength(1)
    expect(state.specialHours[0]).toMatchObject({
      name: "Natal estendido",
      endDate: new Date("2026-12-27T00:00:00.000Z"),
    })
  })

  it("confere de novo dentro da transação, depois da trava", async () => {
    // Outro salvamento gravou "no meio do caminho": só o `tx` enxerga.
    state.specialHours = []
    state.specialHoursOnlyInTx = [
      stored({ id: "outro", name: "Outro", start: "2026-12-22" }),
    ]
    const result = await saveSpecialHours(decemberInput())
    expect(result).toMatchObject({ success: false, needsConfirmation: false })
    if (!result.success && !result.needsConfirmation) {
      expect(result.message).toMatch(/"Outro" \(22\/12\/2026\)/)
    }
    expect(state.specialHours).toHaveLength(0)
    const lock = state.log.indexOf("lock:special-hours")
    const read = state.log.indexOf("specialHours.findMany")
    expect(lock).toBeGreaterThanOrEqual(0)
    expect(read).toBeGreaterThan(lock)
    expect(state.log).not.toContain("specialHours.create")
  })
})

describe("saveSpecialHours: aviso de agendamentos fora do horário", () => {
  beforeEach(() => {
    state.bookings = [
      // seg 21/12, 19:30–20:00: cabe na semana e no estendido.
      at("b1", "2026-12-21", "19:30"),
      // sex 25/12, 10:00: o Natal fechado deixa de fora.
      at("b2", "2026-12-25", "10:00"),
      // sex 25/12, 11:00, cancelado: não conta.
      at("b3", "2026-12-25", "11:00", { status: "CANCELADO" }),
      // sex 25/12, 12:00, de outro barbeiro.
      at("b4", "2026-12-25", "12:00", { barberId: "th" }),
    ]
  })

  it("lista quem fica de fora e não grava", async () => {
    const result = await saveSpecialHours(closedInput("2026-12-25"))
    expect(result).toMatchObject({ success: false, needsConfirmation: true })
    if (!result.success && result.needsConfirmation) {
      expect(result.bookings.map((b) => b.id)).toEqual(["b2", "b4"])
      expect(result.bookings[0]).toMatchObject({
        clientName: "Cliente b2",
        barberName: "Luiz",
        phone: "11912345678",
        time: "10:00–10:30",
      })
      expect(result.bookings[0].dayLabel).toMatch(/25\/12/)
    }
    expect(state.specialHours).toHaveLength(0)
  })

  it("com confirmação grava e não cancela nada", async () => {
    const before = statuses()
    expect(await saveSpecialHours(closedInput("2026-12-25"), true)).toEqual({
      success: true,
    })
    expect(state.specialHours).toHaveLength(1)
    expect(statuses()).toEqual(before)
  })

  it("especial só de um barbeiro avisa só sobre os dele", async () => {
    const result = await saveSpecialHours(
      closedInput("2026-12-25", { barberId: "th" }),
    )
    expect(result).toMatchObject({ needsConfirmation: true })
    if (!result.success && result.needsConfirmation) {
      expect(result.bookings.map((b) => b.id)).toEqual(["b4"])
    }
  })

  it("encurtar o horário avisa; estender não", async () => {
    expect(await saveSpecialHours(decemberInput())).toEqual({ success: true })
    const id = state.specialHours[0].id
    const shorter = await saveSpecialHours(
      decemberInput({ id, closeMinute: 19 * 60 }),
    )
    expect(shorter).toMatchObject({ needsConfirmation: true })
    if (!shorter.success && shorter.needsConfirmation) {
      expect(shorter.bookings.map((b) => b.id)).toEqual(["b1"])
    }
  })

  it("trocar só o nome não pede nova confirmação", async () => {
    await saveSpecialHours(closedInput("2026-12-25"), true)
    const id = state.specialHours[0].id
    expect(
      await saveSpecialHours(closedInput("2026-12-25", { id, name: "Natal" })),
    ).toEqual({ success: true })
    expect(state.specialHours[0].name).toBe("Natal")
  })

  it("dia bloqueado já fecha o dia: o especial não muda nada nele", async () => {
    state.blockedDates = [
      {
        id: "bd",
        date: dayKeyToDateOnly("2026-12-25"),
        barberId: null,
        reason: "Feriado",
      },
    ]
    expect(await saveSpecialHours(closedInput("2026-12-25"))).toEqual({
      success: true,
    })
  })
})

describe("deleteSpecialHours", () => {
  beforeEach(() => {
    state.specialHours = [
      stored({
        id: "domingo",
        start: "2026-12-27",
        openMinute: 10 * 60,
        closeMinute: 14 * 60,
      }),
    ]
  })

  it("sem agendamento no período, exclui direto", async () => {
    expect(await deleteSpecialHours("domingo")).toEqual({ success: true })
    expect(state.specialHours).toHaveLength(0)
  })

  it("domingo aberto com agendamento: avisa, e só exclui com confirmação, sem cancelar", async () => {
    state.bookings = [at("b1", "2026-12-27", "10:00")]
    const first = await deleteSpecialHours("domingo")
    expect(first).toMatchObject({ success: false, needsConfirmation: true })
    if (!first.success && first.needsConfirmation) {
      expect(first.bookings.map((b) => b.id)).toEqual(["b1"])
    }
    expect(state.specialHours).toHaveLength(1)

    expect(await deleteSpecialHours("domingo", true)).toEqual({
      success: true,
    })
    expect(state.specialHours).toHaveLength(0)
    expect(statuses()).toEqual(["b1:CONFIRMADO"])
  })

  it("id inexistente", async () => {
    expect(await deleteSpecialHours("nao-existe")).toMatchObject({
      success: false,
      message: "Horário especial não encontrado.",
    })
  })
})

describe("saveSchedule: o aviso do horário da semana respeita o especial", () => {
  it("dia coberto por especial não entra no aviso ao fechar a semana mais cedo", async () => {
    state.specialHours = [stored({ start: "2026-12-21", end: "2026-12-21" })]
    state.bookings = [
      // seg 21/12, 19:30: o especial (9:00–22:00) manda nesse dia.
      at("b1", "2026-12-21", "19:30"),
      // ter 22/12, 19:30: sem especial, a semana manda.
      at("b2", "2026-12-22", "19:30"),
    ]
    const weeklyHours = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
      weekday,
      isOpen: weekday !== 0,
      openMinute: 540,
      closeMinute: 1140, // 19:00
    }))
    const result = await saveSchedule({
      weeklyHours,
      settings: {
        slotStepMinutes: 30,
        smartGrouping: true,
        minNoticeMinutes: 30,
      },
    })
    expect(result).toMatchObject({ success: false, needsConfirmation: true })
    if (!result.success && result.needsConfirmation) {
      expect(result.bookings.map((b) => b.id)).toEqual(["b2"])
    }
  })
})
