import { readdirSync, readFileSync, statSync } from "node:fs"
import { join, relative } from "node:path"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { type FakeBooking, resetFakeDb, state } from "../_test/fake-db"
import { MAX_GUEST_TOKENS } from "../_lib/booking-link"
import { barbershopDateTime } from "../_lib/timezone"

// Link privado do agendamento de ponta a ponta, com o banco falso em memória
// (nada aqui toca o Postgres). Roda nos dois fusos (`npm test`).

vi.mock("server-only", () => ({}))
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }))
vi.mock("../_lib/prisma", async () => ({
  db: (await import("../_test/fake-db")).fakeDb,
}))
// Sessão controlada por teste: `null` é visitante.
let session: { user: { id: string; name?: string } } | null = null
vi.mock("../_lib/auth-config", () => ({ auth: vi.fn(async () => session) }))
// A página: só a decisão entre 404 e conteúdo interessa aqui, sem renderizar.
vi.mock("../_components/ui/header", () => ({ default: () => null }))
vi.mock("../_components/ui/booking-link-view", () => ({
  default: () => null,
}))
vi.mock("../_lib/barbers", () => ({
  hasMultipleActiveBarbers: vi.fn(async () => false),
}))

const { cancelBookingByToken } = await import("./cancel-booking-by-token")
const { getGuestBookings } = await import("./get-guest-bookings")
const { claimGuestBookings } = await import("./claim-guest-bookings")
const { createBooking } = await import("./create-booking")
const { getOccupancy } = await import("./get-occupancy")
const { getBlockedDates } = await import("./get-blocked-dates")
const { deleteBooking } = await import("./delete-booking")
const { GET: getIcs } = await import("../api/agendamento/[token]/route")
const { default: BookingLinkPage } = await import("../agendamento/[token]/page")

const token = (char: string) => char.repeat(43)
const T1 = token("a")
const T2 = token("b")
const T3 = token("c")
const UNKNOWN = token("z")
const PHONE = "11912345678"

const hoursFromNow = (hours: number) =>
  new Date(Date.now() + hours * 60 * 60_000)

const booking = (overrides: Partial<FakeBooking> = {}): FakeBooking => ({
  id: "b-1",
  barberId: "luiz",
  date: hoursFromNow(48),
  durationMinutes: 30,
  status: "CONFIRMADO",
  guestName: "Maria Teste",
  guestPhone: PHONE,
  accessToken: T1,
  userId: null,
  ...overrides,
})

beforeEach(() => {
  resetFakeDb()
  session = null
})

describe("cancelBookingByToken", () => {
  it("futuro e CONFIRMADO vira CANCELADO, sem apagar, e libera o horário", async () => {
    const date = barbershopDateTime("2099-03-02", "10:00") // segunda-feira
    state.bookings = [booking({ date })]

    const result = await cancelBookingByToken(T1)
    expect(result).toEqual({
      success: true,
      alreadyCancelled: false,
      message: "Agendamento cancelado. O horário ficou livre.",
    })
    expect(state.bookings).toHaveLength(1)
    expect(state.bookings[0].status).toBe("CANCELADO")

    // O mesmo horário volta a ser reservável por outra pessoa.
    const again = await createBooking({
      serviceIds: ["corte"],
      barberId: "luiz",
      date,
      guestName: "Outra Pessoa",
      phone: "11987654321",
    })
    expect(again.success).toBe(true)
  })

  it("cancelar de novo é idempotente e não grava nada", async () => {
    state.bookings = [booking()]
    await cancelBookingByToken(T1)
    const updatedAt = state.bookings[0].updatedAt
    const second = await cancelBookingByToken(T1)
    expect(second).toEqual({
      success: true,
      alreadyCancelled: true,
      message: "Este agendamento já estava cancelado.",
    })
    expect(state.bookings[0].status).toBe("CANCELADO")
    expect(state.bookings[0].updatedAt).toBe(updatedAt)
  })

  it("horário que já passou é recusado", async () => {
    state.bookings = [booking({ date: hoursFromNow(-1) })]
    const result = await cancelBookingByToken(T1)
    expect(result.success).toBe(false)
    expect(result.message).toMatch(/já passou/)
    expect(state.bookings[0].status).toBe("CONFIRMADO")
  })

  it("concluído não cancela", async () => {
    state.bookings = [booking({ status: "CONCLUIDO" })]
    expect((await cancelBookingByToken(T1)).success).toBe(false)
    expect(state.bookings[0].status).toBe("CONCLUIDO")
  })

  it("token malformado e inexistente: a mesma resposta, sem dados", async () => {
    state.bookings = [booking()]
    const unknown = await cancelBookingByToken(UNKNOWN)
    const malformed = await cancelBookingByToken("nao-e-token")
    const notString = await cancelBookingByToken({ accessToken: T1 })
    expect(unknown).toEqual(malformed)
    expect(notString).toEqual(malformed)
    expect(unknown).toEqual({
      success: false,
      message: "Agendamento não encontrado. Confira o link.",
    })
    expect(state.bookings[0].status).toBe("CONFIRMADO")
  })

  it("a resposta nunca traz o token nem dados do agendamento", async () => {
    state.bookings = [booking()]
    const text = JSON.stringify(await cancelBookingByToken(T1))
    expect(text).not.toContain(T1)
    expect(text).not.toContain(PHONE)
    expect(text).not.toContain("Maria")
  })
})

describe("getGuestBookings", () => {
  it("só futuros e CONFIRMADOS, com os campos mínimos e sem telefone", async () => {
    state.bookings = [
      booking({ id: "futuro", accessToken: T1 }),
      booking({ id: "cancelado", accessToken: T2, status: "CANCELADO" }),
      booking({ id: "passado", accessToken: T3, date: hoursFromNow(-2) }),
    ]
    const result = await getGuestBookings([T1, T2, T3, UNKNOWN])
    expect(result).toHaveLength(1)
    const [first] = result!
    expect(Object.keys(first).sort()).toEqual([
      "barberName",
      "date",
      "durationMinutes",
      "serviceNames",
      "status",
      "token",
    ])
    expect(first).toMatchObject({
      token: T1,
      status: "CONFIRMADO",
      serviceNames: "Corte",
      durationMinutes: 30,
    })
    const text = JSON.stringify(result)
    expect(text).not.toContain(PHONE)
    expect(text).not.toContain("Maria")
    expect(text).not.toContain("futuro") // nem o id
  })

  it(`aceita no máximo ${MAX_GUEST_TOKENS} tokens`, async () => {
    state.bookings = [booking()]
    const ten = [T1, ...Array.from({ length: 9 }, (_, i) => token(String(i)))]
    expect(await getGuestBookings(ten)).toHaveLength(1)
    expect(await getGuestBookings([...ten, token("y")])).toBeNull()
  })

  it("valida o formato: ignora o que não é token e recusa o que não é lista", async () => {
    state.bookings = [booking()]
    expect(await getGuestBookings(["", "abc", 42, null, T1])).toHaveLength(1)
    expect(await getGuestBookings(["abc"])).toEqual([])
    expect(await getGuestBookings(T1)).toBeNull()
    expect(await getGuestBookings({ 0: T1 })).toBeNull()
  })

  it("com login, o que já é da conta fica de fora (sem duplicar)", async () => {
    session = { user: { id: "u1" } }
    state.bookings = [
      booking({ id: "meu", accessToken: T1, userId: "u1" }),
      booking({ id: "visitante", accessToken: T2, userId: null }),
    ]
    const result = await getGuestBookings([T1, T2])
    expect(result?.map((b) => b.token)).toEqual([T2])
  })
})

describe("claimGuestBookings (vincular ao perfil)", () => {
  it("exige login", async () => {
    state.bookings = [booking()]
    const result = await claimGuestBookings([T1])
    expect(result.success).toBe(false)
    expect(state.bookings[0].userId).toBeNull()
  })

  it("vincula uma vez e é idempotente", async () => {
    session = { user: { id: "u1" } }
    state.bookings = [booking()]
    expect(await claimGuestBookings([T1])).toEqual({
      success: true,
      linkedTokens: [T1],
    })
    expect(state.bookings[0].userId).toBe("u1")
    expect(await claimGuestBookings([T1])).toEqual({
      success: true,
      linkedTokens: [T1],
    })
    expect(state.bookings[0].userId).toBe("u1")
  })

  it("recusa token inválido", async () => {
    session = { user: { id: "u1" } }
    state.bookings = [booking()]
    expect(await claimGuestBookings(["abc", UNKNOWN])).toEqual({
      success: true,
      linkedTokens: [],
    })
    expect(await claimGuestBookings(T1)).toMatchObject({ success: false })
    expect(
      await claimGuestBookings(Array.from({ length: 11 }, () => T1)),
    ).toMatchObject({ success: false })
    expect(state.bookings[0].userId).toBeNull()
  })

  it("nunca troca o dono e não vaza dados da outra conta", async () => {
    session = { user: { id: "intruso" } }
    state.users = { dona: "Dona Original" }
    state.bookings = [booking({ userId: "dona" })]
    const result = await claimGuestBookings([T1])
    expect(result).toEqual({ success: true, linkedTokens: [] })
    expect(state.bookings[0].userId).toBe("dona")
    const text = JSON.stringify(result)
    expect(text).not.toContain("dona")
    expect(text).not.toContain("Dona Original")
    expect(text).not.toContain(PHONE)
  })

  it("só CONFIRMADO e futuro; nunca por telefone", async () => {
    session = { user: { id: "u1" } }
    state.bookings = [
      booking({ id: "cancelado", accessToken: T1, status: "CANCELADO" }),
      booking({ id: "passado", accessToken: T2, date: hoursFromNow(-3) }),
      // Mesmo telefone, mas o token não foi enviado: não vincula.
      booking({ id: "mesmo-telefone", accessToken: T3 }),
    ]
    expect(await claimGuestBookings([T1, T2])).toEqual({
      success: true,
      linkedTokens: [],
    })
    expect(state.bookings.every((b) => b.userId === null)).toBe(true)
  })
})

describe("GET /api/agendamento/<token>.ics", () => {
  const call = (segment: string) =>
    getIcs(new Request("http://localhost/x"), {
      params: Promise.resolve({ token: segment }),
    })

  it("token válido: evento com horário, duração, local e lembrete", async () => {
    state.bookings = [
      booking({ date: barbershopDateTime("2099-03-02", "10:00") }),
    ]
    const response = await call(`${T1}.ics`)
    expect(response.status).toBe(200)
    expect(response.headers.get("Cache-Control")).toBe("no-store")
    expect(response.headers.get("Content-Type")).toBe(
      "text/calendar; charset=utf-8",
    )
    const body = await response.text()
    expect(body).toContain("DTSTART:20990302T130000Z")
    expect(body).toContain("DTEND:20990302T133000Z")
    expect(body).toContain("SUMMARY:Nobre Barbearia — Corte")
    expect(body).toContain("LOCATION:Rua de Teste\\, 123")
    expect(body).toContain("TRIGGER:-PT60M")
    // Nem o link, nem o telefone, nem o nome vão para a agenda do cliente.
    expect(body).not.toContain(T1)
    expect(body).not.toContain(PHONE)
    expect(body).not.toContain("Maria")
  })

  it("malformado, inexistente e fora da janela: o mesmo 404 sem dados", async () => {
    state.bookings = [
      booking({ accessToken: T2, date: hoursFromNow(-24 * 40) }),
    ]
    const responses = await Promise.all([
      call(`${UNKNOWN}.ics`),
      call("abc.ics"),
      call(T1), // sem .ics
      call(`${T2}.ics`), // passou da janela do link
    ])
    for (const response of responses) {
      expect(response.status).toBe(404)
      expect(response.headers.get("Cache-Control")).toBe("no-store")
      expect(await response.text()).toBe("Not found")
    }
  })
})

describe("página /agendamento/[token]", () => {
  const render = (value: string) =>
    BookingLinkPage({ params: Promise.resolve({ token: value }) })

  const expectNotFound = async (value: string) => {
    const error = await render(value).then(
      () => null,
      (thrown: unknown) => thrown,
    )
    expect(error).toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" })
  }

  it("malformado, inexistente e fora da janela: o mesmo 404", async () => {
    state.bookings = [
      booking({ accessToken: T2, date: hoursFromNow(-24 * 40) }),
    ]
    await expectNotFound("abc")
    await expectNotFound(UNKNOWN)
    await expectNotFound(T2)
    await expectNotFound(`${T1}/../x`)
  })

  it("token válido mostra os dados, sem telefone completo nem id", async () => {
    state.bookings = [booking({ id: "id-secreto-do-agendamento" })]
    const element = await render(T1)
    const text = JSON.stringify(element)
    expect(text).toContain("Maria Teste")
    expect(text).toContain("••••-5678")
    expect(text).not.toContain(PHONE)
    expect(text).not.toContain("id-secreto-do-agendamento")
  })

  it("agendamento do barbeiro sem telefone: nome digitado, sem telefone", async () => {
    state.users = { "u-luiz": "Luiz Fernando Teste" }
    state.userRoles = { "u-luiz": "BARBEIRO" }
    state.bookings = [
      booking({ userId: "u-luiz", guestName: "João", guestPhone: null }),
    ]
    const view = JSON.stringify(await render(T1))
    expect(view).toContain('"clientName":"João"')
    expect(view).toContain('"phoneTail":null')
    expect(view).not.toMatch(/undefined|Sem telefone/)
  })
})

describe("GET /api/agendamento/<token>.ics sem telefone", () => {
  it("o arquivo sai igual, sem linha de telefone", async () => {
    state.bookings = [
      booking({
        guestPhone: null,
        date: barbershopDateTime("2099-03-02", "10:00"),
      }),
    ]
    const response = await getIcs(new Request("http://localhost/x"), {
      params: Promise.resolve({ token: `${T1}.ics` }),
    })
    expect(response.status).toBe(200)
    const body = await response.text()
    expect(body).toContain("DTSTART:20990302T130000Z")
    expect(body).not.toMatch(/null|undefined|Telefone/)
  })
})

describe("nenhuma outra action pública devolve o token", () => {
  it("ocupação, dias bloqueados e cancelamento da conta", async () => {
    session = { user: { id: "u1" } }
    state.bookings = [booking({ userId: "u1" })]
    const today = new Date().toISOString().slice(0, 10)
    const results = await Promise.all([
      getOccupancy({ from: today, to: "2099-12-31" }),
      getOccupancy(undefined),
      getBlockedDates(),
      deleteBooking("b-1"),
    ])
    expect(JSON.stringify(results)).not.toContain(T1)
  })

  it("só os arquivos revisados mencionam `accessToken`", () => {
    const root = join(__dirname, "..")
    const allowed = new Set([
      "_actions/create-booking.ts",
      "_actions/cancel-booking-by-token.ts",
      "_actions/get-guest-bookings.ts",
      "_actions/claim-guest-bookings.ts",
      "_lib/booking-access.ts",
      // Comentários: o formato e o índice único.
      "_lib/booking-link.ts",
      "_lib/booking-token.ts",
      // Recebe o token na resposta do próprio createBooking (quem criou).
      "_components/ui/booking-flow.tsx",
      "_test/fake-db.ts",
    ])
    const found: string[] = []
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name)
        if (name === "generated" || name === "node_modules") continue
        if (statSync(path).isDirectory()) walk(path)
        else if (/\.(ts|tsx)$/.test(name) && !/\.test\.ts$/.test(name)) {
          if (readFileSync(path, "utf8").includes("accessToken"))
            found.push(relative(root, path).replace(/\\/g, "/"))
        }
      }
    }
    walk(root)
    expect(found.sort()).toEqual([...allowed].sort())
  })
})
