import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import {
  base64UrlToBytes,
  iosVersion,
  type PushEnvironment,
  resolvePushState,
  sameKey,
} from "./push-support"

const ANDROID_CHROME =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"
const IPHONE_17 =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Mobile/15E148 Safari/604.1"
const IPHONE_16_3 =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 16_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.3 Mobile/15E148 Safari/604.1"
const IPAD_AS_MAC =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Safari/605.1.15"
const INSTAGRAM_ANDROID =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36 Instagram 309.0.0.40.113 Android"

const env = (overrides: Partial<PushEnvironment> = {}): PushEnvironment => ({
  configured: true,
  userAgent: ANDROID_CHROME,
  maxTouchPoints: 5,
  standalone: false,
  hasServiceWorker: true,
  hasPushManager: true,
  hasNotification: true,
  permission: "default",
  subscribed: false,
  ...overrides,
})

describe("resolvePushState", () => {
  it("Android no Chrome, sem pedir permissão ainda: botão de ativar", () => {
    expect(resolvePushState(env())).toBe("can-enable")
  })

  it("permitido e com assinatura: ativo", () => {
    expect(
      resolvePushState(env({ permission: "granted", subscribed: true })),
    ).toBe("enabled")
  })

  it("permitido mas sem assinatura neste navegador: ativar de novo", () => {
    expect(resolvePushState(env({ permission: "granted" }))).toBe("can-enable")
  })

  it("permissão negada", () => {
    expect(resolvePushState(env({ permission: "denied" }))).toBe("denied")
  })

  it("navegador sem Push API", () => {
    expect(
      resolvePushState(env({ hasPushManager: false, permission: null })),
    ).toBe("unsupported")
    expect(resolvePushState(env({ hasServiceWorker: false }))).toBe(
      "unsupported",
    )
  })

  it("servidor sem chave VAPID vence tudo", () => {
    expect(
      resolvePushState(
        env({ configured: false, permission: "granted", subscribed: true }),
      ),
    ).toBe("unconfigured")
  })

  it("navegador embutido de app", () => {
    expect(resolvePushState(env({ userAgent: INSTAGRAM_ANDROID }))).toBe(
      "in-app-browser",
    )
  })

  it("iPhone no Safari (fora da Tela de Início): guia para instalar", () => {
    expect(
      resolvePushState(
        env({
          userAgent: IPHONE_17,
          hasPushManager: false,
          hasNotification: false,
          permission: null,
        }),
      ),
    ).toBe("ios-add-to-home-screen")
  })

  it("iPad que se diz Mac também é guiado para a Tela de Início", () => {
    expect(
      resolvePushState(
        env({
          userAgent: IPAD_AS_MAC,
          hasPushManager: false,
          permission: null,
        }),
      ),
    ).toBe("ios-add-to-home-screen")
  })

  it("Mac de verdade (sem toque) segue o caminho do navegador", () => {
    expect(
      resolvePushState(env({ userAgent: IPAD_AS_MAC, maxTouchPoints: 0 })),
    ).toBe("can-enable")
  })

  it("iPhone aberto pela Tela de Início: ativar, negado ou ativo", () => {
    const iphone = { userAgent: IPHONE_17, standalone: true }
    expect(resolvePushState(env(iphone))).toBe("can-enable")
    expect(resolvePushState(env({ ...iphone, permission: "denied" }))).toBe(
      "denied",
    )
    expect(
      resolvePushState(
        env({ ...iphone, permission: "granted", subscribed: true }),
      ),
    ).toBe("enabled")
  })

  it("iPhone com iOS anterior ao 16.4", () => {
    expect(
      resolvePushState(env({ userAgent: IPHONE_16_3, hasPushManager: false })),
    ).toBe("ios-outdated")
  })
})

describe("iosVersion", () => {
  it("lê a versão do iPhone e do iPad que se diz Mac", () => {
    expect(iosVersion(IPHONE_17)).toEqual({ major: 17, minor: 2 })
    expect(iosVersion(IPHONE_16_3)).toEqual({ major: 16, minor: 3 })
    expect(iosVersion(IPAD_AS_MAC)).toEqual({ major: 17, minor: 2 })
  })
})

describe("base64UrlToBytes e sameKey", () => {
  it("converte base64url sem padding e compara bytes", () => {
    const key = "BAEC_-8"
    const bytes = base64UrlToBytes(key)
    expect([...bytes]).toEqual([4, 1, 2, 255, 239])
    expect(sameKey(bytes.buffer, bytes)).toBe(true)
    expect(sameKey(new Uint8Array([4, 1, 2, 255, 238]), bytes)).toBe(false)
    expect(sameKey(null, bytes)).toBe(false)
  })
})

describe("arquivos públicos do app do painel", () => {
  const read = (path: string) =>
    readFileSync(new URL(`../../public/${path}`, import.meta.url), "utf8")

  it("o manifest abre e fica em /admin, com as cores da marca", () => {
    const manifest = JSON.parse(read("admin.webmanifest"))
    expect(manifest).toMatchObject({
      name: "Nobre Barbearia",
      start_url: "/admin",
      scope: "/admin",
      display: "standalone",
      theme_color: "#1E2A1C",
      background_color: "#1E2A1C",
    })
    const sizes = manifest.icons.map((icon: { sizes: string }) => icon.sizes)
    expect(sizes).toEqual(expect.arrayContaining(["192x192", "512x512"]))
  })

  it("o service worker não faz cache nem intercepta pedidos", () => {
    const sw = read("sw.js")
    expect(sw).not.toMatch(/addEventListener\(\s*["']fetch["']/)
    expect(sw).not.toMatch(/\bcaches\b/)
    expect(sw).toMatch(/addEventListener\(\s*["']push["']/)
    expect(sw).toMatch(/addEventListener\(\s*["']notificationclick["']/)
  })
})
