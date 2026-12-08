import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest"
import { resetFakeDb, state, type FakeBooking } from "@/app/_test/fake-db"
import { barbershopDateTime } from "@/app/_lib/timezone"

// `saveTimeBlock` e `deleteTimeBlock` com o banco falso em memória: nada aqui
// toca o Postgres. Roda nos dois fusos (`npm test`).

const { requireBarbeiro } = vi.hoisted(() => ({
  requireBarbeiro: vi.fn(async () => ({ user: { role: "BARBEIRO" } })),
}))

vi.mock("server-only", () => ({}))
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }))
vi.mock("@/app/_lib/auth", () => ({ requireBarbeiro }))
vi.mock("@/app/_lib/prisma", async () => ({
  db: (await import("@/app/_test/fake-db")).fakeDb,
}))

const { saveTimeBlock, deleteTimeBlock } = await import("./actions")

// "Agora": segunda, 2026-12-07, 09:00 em São Paulo (12:00 UTC). Só o `Date`
// é falso, para os testes não dependerem do dia em que rodam.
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

/** "Almoço, 12:00–13:00, seg a sáb, todo dia", como a tela manda. */
const lunchInput = (extra: Record<string, unknown> = {}) => ({
  name: "Almoço",
  startMinute: 12 * 60,
  endMinute: 13 * 60,
  kind: "weekly",
  date: null,
  weekdays: [6, 1, 2, 3, 4, 5],
  validFrom: null,
  validUntil: null,
  active: true,
  barberId: null,
  ...extra,
})

beforeEach(() => {
  resetFakeDb()
  requireBarbeiro.mockClear()
  state.bookings = [
    // ter 08/12, 11:45–12:15: entra no almoço.
    at("b1", "2026-12-08", "11:45"),
    // qua 09/12, 11:30–12:00: encosta, não colide.
    at("b2", "2026-12-09", "11:30"),
    // dom 13/12, 12:00: o almoço é de seg a sáb.
    at("b3", "2026-12-13", "12:00"),
    // qui 10/12, 12:15, cancelado: não conta.
    at("b4", "2026-12-10", "12:15", { status: "CANCELADO" }),
    // sáb 05/12, 12:00: já passou.
    at("b5", "2026-12-05", "12:00"),
  ]
})

const statuses = () => state.bookings.map((b) => `${b.id}:${b.status}`)

describe("saveTimeBlock: bloqueio repetido", () => {
  it("cria sem aviso quando nada colide", async () => {
    state.bookings = state.bookings.filter((b) => b.id !== "b1")
    expect(await saveTimeBlock(lunchInput())).toEqual({ success: true })
    expect(state.timeBlocks).toHaveLength(1)
    expect(state.timeBlocks[0]).toMatchObject({
      name: "Almoço",
      startMinute: 720,
      endMinute: 780,
      date: null,
      weekdays: [1, 2, 3, 4, 5, 6],
      validFrom: null,
      validUntil: null,
      active: true,
      barberId: null,
    })
    expect(requireBarbeiro).toHaveBeenCalled()
  })

  it("avisa listando o agendamento que colide e não grava", async () => {
    const result = await saveTimeBlock(lunchInput())
    expect(result).toMatchObject({ success: false, needsConfirmation: true })
    if (!result.success && result.needsConfirmation) {
      expect(result.bookings.map((b) => b.id)).toEqual(["b1"])
      expect(result.bookings[0]).toMatchObject({
        clientName: "Cliente b1",
        barberName: "Luiz",
        time: "11:45–12:15",
      })
      expect(result.bookings[0].dayLabel).toMatch(/08\/12/)
    }
    expect(state.timeBlocks).toHaveLength(0)
  })

  it("com confirmação grava e não cancela nada", async () => {
    const before = statuses()
    expect(await saveTimeBlock(lunchInput(), true)).toEqual({ success: true })
    expect(state.timeBlocks).toHaveLength(1)
    expect(statuses()).toEqual(before)
  })

  it("trocar só o nome não pede nova confirmação", async () => {
    await saveTimeBlock(lunchInput(), true)
    const id = state.timeBlocks[0].id
    const result = await saveTimeBlock(lunchInput({ id, name: "Intervalo" }))
    expect(result).toEqual({ success: true })
    expect(state.timeBlocks).toHaveLength(1)
    expect(state.timeBlocks[0].name).toBe("Intervalo")
  })

  it("editar a faixa avisa só sobre quem passou a colidir", async () => {
    await saveTimeBlock(lunchInput(), true)
    const id = state.timeBlocks[0].id
    // 11:00–12:00 pega o b2 (11:30–12:00) e também o b1, mas o b1 já estava
    // no bloqueio de antes: o aviso é só do b2.
    const result = await saveTimeBlock(
      lunchInput({ id, startMinute: 11 * 60, endMinute: 12 * 60 }),
    )
    expect(result).toMatchObject({ success: false, needsConfirmation: true })
    if (!result.success && result.needsConfirmation) {
      expect(result.bookings.map((b) => b.id)).toEqual(["b2"])
    }
    expect(state.timeBlocks[0].startMinute).toBe(720)

    expect(
      await saveTimeBlock(
        lunchInput({ id, startMinute: 11 * 60, endMinute: 12 * 60 }),
        true,
      ),
    ).toEqual({ success: true })
    expect(state.timeBlocks[0]).toMatchObject({
      startMinute: 660,
      endMinute: 720,
    })
  })

  it("desativar grava sem aviso; reativar avisa de novo", async () => {
    await saveTimeBlock(lunchInput(), true)
    const id = state.timeBlocks[0].id

    expect(await saveTimeBlock(lunchInput({ id, active: false }))).toEqual({
      success: true,
    })
    expect(state.timeBlocks[0].active).toBe(false)

    const reactivate = await saveTimeBlock(lunchInput({ id, active: true }))
    expect(reactivate).toMatchObject({
      success: false,
      needsConfirmation: true,
    })
    expect(state.timeBlocks[0].active).toBe(false)
  })

  it("respeita a validade ao procurar colisões", async () => {
    // Termina antes do b1 (08/12): nada colide.
    expect(
      await saveTimeBlock(lunchInput({ validUntil: "2026-12-07" })),
    ).toEqual({ success: true })
    // Começa depois do b1: nada colide.
    expect(
      await saveTimeBlock(lunchInput({ validFrom: "2026-12-09" })),
    ).toEqual({ success: true })
    // Inclui o dia do b1 (inclusive nas duas pontas): avisa.
    expect(
      await saveTimeBlock(
        lunchInput({ validFrom: "2026-12-08", validUntil: "2026-12-08" }),
      ),
    ).toMatchObject({ success: false, needsConfirmation: true })
  })

  it("bloqueio só de outro barbeiro não colide com o agendamento do Luiz", async () => {
    expect(await saveTimeBlock(lunchInput({ barberId: "th" }))).toEqual({
      success: true,
    })
    expect(state.timeBlocks[0].barberId).toBe("th")
  })

  it("nome em branco vira Almoço", async () => {
    await saveTimeBlock(lunchInput({ name: "   " }), true)
    expect(state.timeBlocks[0].name).toBe("Almoço")
  })

  it.each([
    [{ endMinute: 12 * 60 }, /depois do início/],
    [{ startMinute: 12 * 60 + 2 }, /múltiplos de 5/],
    [{ weekdays: [] }, /pelo menos um dia/],
    [{ weekdays: [7] }, /Dia da semana inválido/],
    [{ validFrom: "2027-01-10", validUntil: "2027-01-01" }, /data inicial/],
    [{ validFrom: "10/01/2027" }, /Data inválida/],
    [{ barberId: "ninguem" }, /Barbeiro não encontrado/],
  ])("recusa entrada inválida %j", async (extra, message) => {
    const result = await saveTimeBlock(lunchInput(extra))
    expect(result).toMatchObject({ success: false, needsConfirmation: false })
    if (!result.success && !result.needsConfirmation) {
      expect(result.message).toMatch(message)
    }
    expect(state.timeBlocks).toHaveLength(0)
  })
})

describe("saveTimeBlock: bloqueio avulso", () => {
  const single = (extra: Record<string, unknown> = {}) =>
    lunchInput({ kind: "single", date: "2026-12-08", weekdays: [], ...extra })

  it("colide só no dia escolhido", async () => {
    expect(await saveTimeBlock(single())).toMatchObject({
      needsConfirmation: true,
    })
    expect(await saveTimeBlock(single({ date: "2026-12-11" }))).toEqual({
      success: true,
    })
    expect(state.timeBlocks[0]).toMatchObject({ weekdays: [], validFrom: null })
  })

  it("não aceita criar num dia que já passou", async () => {
    const result = await saveTimeBlock(single({ date: "2026-12-01" }))
    expect(result).toMatchObject({ success: false, needsConfirmation: false })
  })
})

describe("deleteTimeBlock", () => {
  it("exclui, e excluir de novo avisa que não existe", async () => {
    await saveTimeBlock(lunchInput(), true)
    const id = state.timeBlocks[0].id
    requireBarbeiro.mockClear()

    expect(await deleteTimeBlock(id)).toEqual({ success: true })
    expect(state.timeBlocks).toHaveLength(0)
    expect(requireBarbeiro).toHaveBeenCalled()

    expect(await deleteTimeBlock(id)).toEqual({
      success: false,
      message: "Bloqueio não encontrado.",
    })
  })
})
