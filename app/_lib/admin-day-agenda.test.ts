import { describe, expect, it } from "vitest"
import { groupDayAgenda } from "./admin-day-agenda"
import { barbershopDateTime } from "./timezone"

// Roda nos dois fusos (`npm test`): os minutos são de São Paulo.

const DAY = "2026-12-23"

type Status = "CONFIRMADO" | "CONCLUIDO" | "CANCELADO"
const b = (id: string, time: string, status: Status, durationMinutes = 30) => ({
  id,
  status,
  date: barbershopDateTime(DAY, time),
  durationMinutes,
})

describe("groupDayAgenda", () => {
  it("todos os status aparecem, em Confirmado → Concluído → Cancelado", () => {
    const bookings = [
      b("cancelado-10", "10:00", "CANCELADO"),
      b("concluido-11", "11:00", "CONCLUIDO", 90),
      b("confirmado-14", "14:00", "CONFIRMADO"),
      b("confirmado-09", "09:00", "CONFIRMADO"),
      b("cancelado-08", "08:00", "CANCELADO"),
      b("concluido-07", "07:00", "CONCLUIDO"),
    ]
    const agenda = groupDayAgenda(bookings, [], DAY)

    expect(
      agenda.confirmed.map((e) => (e.kind === "booking" ? e.booking.id : "")),
    ).toEqual(["confirmado-09", "confirmado-14"])
    expect(agenda.completed.map((x) => x.id)).toEqual([
      "concluido-07",
      "concluido-11",
    ])
    expect(agenda.cancelled.map((x) => x.id)).toEqual([
      "cancelado-08",
      "cancelado-10",
    ])
    // Nenhum some.
    const total =
      agenda.confirmed.length +
      agenda.completed.length +
      agenda.cancelled.length
    expect(total).toBe(bookings.length)
  })

  it("bloqueios de horário entram entre os confirmados, pela hora", () => {
    const lunch = { id: "almoco", start: 12 * 60, end: 13 * 60 }
    const agenda = groupDayAgenda(
      [
        b("tarde", "14:00", "CONFIRMADO"),
        b("manha", "09:00", "CONFIRMADO"),
        b("feito", "12:00", "CONCLUIDO"),
      ],
      [lunch],
      DAY,
    )
    expect(
      agenda.confirmed.map((e) =>
        e.kind === "booking" ? e.booking.id : e.block.id,
      ),
    ).toEqual(["manha", "almoco", "tarde"])
    expect(agenda.completed.map((x) => x.id)).toEqual(["feito"])
  })

  it("dia só com concluído e cancelado: os dois grupos, confirmados vazio", () => {
    const agenda = groupDayAgenda(
      [b("x", "11:00", "CONCLUIDO"), b("y", "11:00", "CANCELADO")],
      [],
      DAY,
    )
    expect(agenda.confirmed).toEqual([])
    expect(agenda.completed).toHaveLength(1)
    expect(agenda.cancelled).toHaveLength(1)
  })
})
