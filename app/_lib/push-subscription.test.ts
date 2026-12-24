import { describe, expect, it } from "vitest"
import {
  parsePushEndpoint,
  parsePushSubscriptionInput,
  summarizeUserAgent,
  TEST_PUSH_PAYLOAD,
} from "./push-subscription"

const P256DH = `B${"x".repeat(86)}`
const AUTH = "a".repeat(22)

describe("parsePushEndpoint", () => {
  it.each([
    "https://fcm.googleapis.com/fcm/send/abc:APA91b",
    "https://updates.push.services.mozilla.com/wpush/v2/abc",
    "https://web.push.apple.com/QGuid",
    "https://wns2-par02p.notify.windows.com/w/?token=abc",
  ])("aceita o serviço de push %s", (endpoint) => {
    expect(parsePushEndpoint(endpoint)).toBe(endpoint)
  })

  it.each([
    ["http", "http://fcm.googleapis.com/fcm/send/abc"],
    ["outro host", "https://example.com/push"],
    [
      "host que só termina parecido",
      "https://evilfcm.googleapis.com.example.com/x",
    ],
    ["sufixo sem ponto", "https://notfcm.googleapis.com/x"],
    ["com usuário", "https://user:pass@fcm.googleapis.com/x"],
    ["porta estranha", "https://fcm.googleapis.com:8443/x"],
    [
      "endpoint invalidado pelo Chrome",
      "https://permanently-removed.invalid/fcm/send/x",
    ],
    ["texto solto", "não é url"],
    ["vazio", ""],
    ["longo demais", `https://fcm.googleapis.com/${"a".repeat(2100)}`],
  ])("recusa %s", (_, endpoint) => {
    expect(parsePushEndpoint(endpoint)).toBeNull()
  })

  it("recusa o que não é texto", () => {
    expect(parsePushEndpoint(42)).toBeNull()
    expect(parsePushEndpoint(undefined)).toBeNull()
  })
})

describe("parsePushSubscriptionInput", () => {
  const endpoint = "https://fcm.googleapis.com/fcm/send/abc"

  it("devolve só endpoint e as duas chaves", () => {
    expect(
      parsePushSubscriptionInput({
        endpoint,
        expirationTime: null,
        keys: { p256dh: P256DH, auth: AUTH },
        userId: "ignorado",
      }),
    ).toEqual({ endpoint, p256dh: P256DH, auth: AUTH })
  })

  it.each([
    [
      "chave com caractere fora do base64url",
      { p256dh: `${P256DH.slice(1)}+`, auth: AUTH },
    ],
    ["p256dh curta", { p256dh: "B".repeat(40), auth: AUTH }],
    ["auth longa", { p256dh: P256DH, auth: "a".repeat(64) }],
    ["auth ausente", { p256dh: P256DH }],
  ])("recusa %s", (_, keys) => {
    expect(parsePushSubscriptionInput({ endpoint, keys })).toBeNull()
  })
})

describe("summarizeUserAgent", () => {
  it.each([
    [
      "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
      "Chrome · Android",
    ],
    [
      "Mozilla/5.0 (Linux; Android 14; SM-S911B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/121.0.0.0 Mobile Safari/537.36",
      "Samsung Internet · Android",
    ],
    [
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Mobile/15E148 Safari/604.1",
      "Safari · iPhone",
    ],
    // App da Tela de Início: sem `Safari/` no user agent.
    [
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148",
      "Safari · iPhone",
    ],
    [
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
      "Edge · Windows",
    ],
    [
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 14.2; rv:121.0) Gecko/20100101 Firefox/121.0",
      "Firefox · Mac",
    ],
  ])("%s → %s", (userAgent, summary) => {
    expect(summarizeUserAgent(userAgent)).toBe(summary)
  })

  it("sem user agent, ou irreconhecível, fica sem resumo", () => {
    expect(summarizeUserAgent(null)).toBeNull()
    expect(summarizeUserAgent("curl/8.4.0")).toBeNull()
  })
})

describe("TEST_PUSH_PAYLOAD", () => {
  it("é só título e texto fixos, sem dado pessoal", () => {
    expect(Object.keys(TEST_PUSH_PAYLOAD).sort()).toEqual(["body", "title"])
    const text = JSON.stringify(TEST_PUSH_PAYLOAD)
    // Nada de telefone, e-mail, link ou número longo (token, id).
    expect(text).not.toMatch(/\d{4,}|@|https?:|wa\.me|tel:/)
    expect(TEST_PUSH_PAYLOAD.title).toBe("Nobre Barbearia")
  })
})
