import { describe, expect, it } from "vitest"
import { chromeIntentUrl, detectInAppBrowser } from "./in-app-browser"

// User agents de exemplo, no formato que cada app manda. Os navegadores
// comuns (Safari, Chrome, Firefox, Samsung, Edge) NÃO podem ser detectados:
// para eles a tela não muda em nada.

const UA = {
  instagramIphone:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 334.0.4.32.98 (iPhone15,3; iOS 17_5; pt_BR; pt; scale=3.00; 1290x2796; 609312345)",
  instagramAndroid:
    "Mozilla/5.0 (Linux; Android 14; SM-S918B Build/UP1A.231005.007; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/124.0.6367.82 Mobile Safari/537.36 Instagram 330.0.0.40.92 Android (34/14; 480dpi; 1080x2340; samsung; SM-S918B; dm3q; qcom; pt_BR; 597834567)",
  facebookIphone:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/459.0.0.39.104;FBBV/589123456;FBDV/iPhone14,5;FBMD/iPhone;FBSN/iOS;FBSV/17.4;FBSS/3;FBID/phone;FBLC/pt_BR;FBOP/5;FBRV/0]",
  facebookAndroid:
    "Mozilla/5.0 (Linux; Android 13; moto g54 5G Build/T1TDS33.75-38-1-2; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/123.0.6312.118 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/458.0.0.46.107;]",
  messengerIphone:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/MessengerForiOS;FBAV/450.0.0.38.108;FBBV/567890123;FBDV/iPhone13,2;FBMD/iPhone;FBSN/iOS;FBSV/16.6;FBSS/3;FBCR/;FBID/phone;FBLC/pt_BR;FBOP/5]",
  messengerAndroid:
    "Mozilla/5.0 (Linux; Android 12; SM-A325M Build/SP1A.210812.016; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/122.0.6261.105 Mobile Safari/537.36 [FB_IAB/Orca-Android;FBAV/445.0.0.34.118;]",
  tiktokIphone:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 musical_ly_33.6.0 JsSdk/2.0 NetType/WIFI Channel/App Store ByteLocale/pt Region/BR ByteFullLocale/pt-BR isDarkMode/1 WKWebView/1 RevealType/Dialog BytedanceWebview/d8a21c6",
  tiktokAndroid:
    "Mozilla/5.0 (Linux; Android 13; 2201117TG Build/TKQ1.221114.001; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/121.0.6167.178 Mobile Safari/537.36 trill_330604 JsSdk/1.0 NetType/4G Channel/googleplay AppName/musical_ly app_version/33.6.4 ByteLocale/pt-BR ByteFullLocale/pt-BR Region/BR BytedanceWebview/d8a21c6",
  linkedinIphone:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [LinkedInApp]/9.29.6",
  genericAndroidWebview:
    "Mozilla/5.0 (Linux; Android 11; Redmi Note 9 Build/RP1A.200720.011; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0.6099.210 Mobile Safari/537.36",

  safariIphone:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
  safariIpad:
    "Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
  safariMac:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15",
  chromeIphone:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/125.0.6422.80 Mobile/15E148 Safari/604.1",
  chromeAndroid:
    "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Mobile Safari/537.36",
  chromeDesktop:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36",
  samsungAndroid:
    "Mozilla/5.0 (Linux; Android 14; SAMSUNG SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/121.0.0.0 Mobile Safari/537.36",
  firefoxAndroid:
    "Mozilla/5.0 (Android 14; Mobile; rv:126.0) Gecko/126.0 Firefox/126.0",
  firefoxIphone:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/126.0 Mobile/15E148 Safari/605.1.15",
  edgeAndroid:
    "Mozilla/5.0 (Linux; Android 10; HD1913) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Mobile Safari/537.36 EdgA/125.0.2535.51",
} as const

describe("detectInAppBrowser", () => {
  it.each([
    ["instagramIphone", "instagram", "ios"],
    ["instagramAndroid", "instagram", "android"],
    ["facebookIphone", "facebook", "ios"],
    ["facebookAndroid", "facebook", "android"],
    ["messengerIphone", "facebook", "ios"],
    ["messengerAndroid", "facebook", "android"],
    ["tiktokIphone", "tiktok", "ios"],
    ["tiktokAndroid", "tiktok", "android"],
    ["linkedinIphone", "linkedin", "ios"],
    ["genericAndroidWebview", "android-webview", "android"],
  ] as const)("%s → %s no %s", (key, app, platform) => {
    expect(detectInAppBrowser(UA[key])).toEqual({ app, platform })
  })

  it("só com as marcas do Facebook, sem o resto do user agent", () => {
    expect(detectInAppBrowser("Mozilla/5.0 [FBAN/FBIOS;]")?.app).toBe(
      "facebook",
    )
    expect(detectInAppBrowser("Mozilla/5.0 [FBAV/400.0;]")?.app).toBe(
      "facebook",
    )
    expect(detectInAppBrowser("Mozilla/5.0 [FB_IAB/FB4A;]")?.app).toBe(
      "facebook",
    )
  })

  it.each([
    "safariIphone",
    "safariIpad",
    "safariMac",
    "chromeIphone",
    "chromeAndroid",
    "chromeDesktop",
    "samsungAndroid",
    "firefoxAndroid",
    "firefoxIphone",
    "edgeAndroid",
  ] as const)("%s não é navegador embutido", (key) => {
    expect(detectInAppBrowser(UA[key])).toBeNull()
  })

  it("sem user agent não detecta nada", () => {
    expect(detectInAppBrowser("")).toBeNull()
    expect(detectInAppBrowser(null)).toBeNull()
    expect(detectInAppBrowser(undefined)).toBeNull()
  })
})

describe("chromeIntentUrl", () => {
  it("leva caminho e busca, sem o fragmento, para o Chrome", () => {
    expect(
      chromeIntentUrl("https://nobre.example.com/agendamento/abc?x=1#topo"),
    ).toBe(
      "intent://nobre.example.com/agendamento/abc?x=1#Intent;scheme=https;package=com.android.chrome;end",
    )
  })

  it("mantém a porta e o http (ambiente local)", () => {
    expect(chromeIntentUrl("http://192.168.0.10:3000/")).toBe(
      "intent://192.168.0.10:3000/#Intent;scheme=http;package=com.android.chrome;end",
    )
  })

  it("recusa endereço inválido ou de outro esquema", () => {
    expect(chromeIntentUrl("não é url")).toBeNull()
    expect(chromeIntentUrl("javascript:alert(1)")).toBeNull()
  })
})
