import { describe, expect, it, vi } from "vitest"
import {
  getServiceImageKind,
  MAX_ORIGINAL_IMAGE_BYTES,
  MAX_RESIZED_IMAGE_BYTES,
  SERVICE_IMAGE_MESSAGES as MESSAGES,
} from "./service-image-file"
import {
  describeCloudinaryError,
  prepareServiceImage,
  type SignedServiceImageUpload,
  uploadServiceImageToCloudinary,
} from "./service-image-upload"

// Regras do envio da foto de serviço que rodam no navegador, sem DOM: a
// redução entra como função e o `fetch` é falso. Nada aqui fala com a
// Cloudinary.

/** Arquivo com `size` de verdade sem alocar megabytes. */
const fakeFile = (name: string, type: string, size = 1000) => {
  const file = new File(["x"], name, { type })
  Object.defineProperty(file, "size", { value: size })
  return file
}

describe("getServiceImageKind", () => {
  it.each([
    ["foto.jpg", "image/jpeg", "jpeg"],
    ["foto.png", "image/png", "png"],
    ["foto.webp", "image/webp", "webp"],
    ["IMG_0001.HEIC", "image/heic", "heic"],
    ["IMG_0001.HEIF", "image/heif", "heic"],
  ])("%s (%s) é %s", (name, type, kind) => {
    expect(getServiceImageKind({ name, type })).toBe(kind)
  })

  it("usa a extensão quando o tipo vem vazio (HEIC em alguns navegadores)", () => {
    expect(getServiceImageKind({ name: "IMG_0001.HEIC", type: "" })).toBe(
      "heic",
    )
    expect(
      getServiceImageKind({
        name: "foto.jpeg",
        type: "application/octet-stream",
      }),
    ).toBe("jpeg")
  })

  it("recusa o que não é foto aceita", () => {
    expect(getServiceImageKind({ name: "a.gif", type: "image/gif" })).toBe(null)
    expect(
      getServiceImageKind({ name: "a.pdf", type: "application/pdf" }),
    ).toBe(null)
    // Tipo declarado ganha da extensão: um PDF renomeado não passa.
    expect(
      getServiceImageKind({ name: "a.jpg", type: "application/pdf" }),
    ).toBe(null)
    expect(getServiceImageKind({ name: "sem-extensao", type: "" })).toBe(null)
  })
})

describe("prepareServiceImage", () => {
  it("envia a foto reduzida quando o navegador consegue reduzir", async () => {
    const original = fakeFile("foto.jpg", "image/jpeg", 8 * 1024 * 1024)
    const resized = fakeFile("servico.webp", "image/webp", 180_000)
    const resize = vi.fn(async () => resized)

    const result = await prepareServiceImage(original, resize)

    expect(resize).toHaveBeenCalledWith(original)
    expect(result).toEqual({ ok: true, file: resized, resized: true })
  })

  it("foto de 12 MB de celular passa: o limite vale para a reduzida", async () => {
    const original = fakeFile("foto.jpg", "image/jpeg", 12 * 1024 * 1024)
    const result = await prepareServiceImage(original, async () =>
      fakeFile("servico.jpg", "image/jpeg", 300_000),
    )
    expect(result.ok).toBe(true)
  })

  it("HEIC que o navegador não lê vai inteiro, para a Cloudinary converter", async () => {
    const heic = fakeFile("IMG_0001.HEIC", "image/heic", 3 * 1024 * 1024)
    const result = await prepareServiceImage(heic, async () => null)
    expect(result).toEqual({ ok: true, file: heic, resized: false })
  })

  it("redução que lança erro conta como não lida", async () => {
    const heic = fakeFile("IMG_0001.HEIC", "", 3 * 1024 * 1024)
    const result = await prepareServiceImage(heic, async () => {
      throw new Error("decode")
    })
    expect(result).toEqual({ ok: true, file: heic, resized: false })
  })

  it("HEIC acima de 10 MB sem redução no navegador é grande demais", async () => {
    const heic = fakeFile(
      "IMG.HEIC",
      "image/heic",
      MAX_ORIGINAL_IMAGE_BYTES + 1,
    )
    const result = await prepareServiceImage(heic, async () => null)
    expect(result).toEqual({ ok: false, message: MESSAGES.tooLarge })
  })

  it("JPEG que o navegador não lê é erro de leitura, não de formato", async () => {
    const broken = fakeFile("foto.jpg", "image/jpeg")
    const result = await prepareServiceImage(broken, async () => null)
    expect(result).toEqual({ ok: false, message: MESSAGES.unreadable })
  })

  it("formato fora da lista nem tenta ler", async () => {
    const resize = vi.fn()
    const result = await prepareServiceImage(
      fakeFile("anim.gif", "image/gif"),
      resize,
    )
    expect(resize).not.toHaveBeenCalled()
    expect(result).toEqual({ ok: false, message: MESSAGES.invalidFormat })
  })

  it("reduzida acima do limite é recusada", async () => {
    const result = await prepareServiceImage(
      fakeFile("foto.png", "image/png"),
      async () =>
        fakeFile("servico.jpg", "image/jpeg", MAX_RESIZED_IMAGE_BYTES + 1),
    )
    expect(result).toEqual({ ok: false, message: MESSAGES.tooLarge })
  })
})

describe("describeCloudinaryError", () => {
  it.each([
    [
      400,
      "File size too large. Got 12000000. Maximum is 10485760.",
      MESSAGES.tooLarge,
    ],
    [413, undefined, MESSAGES.tooLarge],
    [400, "Image file format gif not allowed", MESSAGES.invalidFormat],
    [400, "Invalid image file", MESSAGES.unreadable],
    [
      401,
      "Invalid Signature abc. String to sign - '...'.",
      MESSAGES.authorization,
    ],
    [
      400,
      "Stale request - reported time is 2026-12-07",
      MESSAGES.authorization,
    ],
    [401, undefined, MESSAGES.authorization],
    [400, "Something else", MESSAGES.rejected],
    [500, "Internal", MESSAGES.generic],
  ])("%i %s", (status, message, expected) => {
    expect(describeCloudinaryError(status, message)).toBe(expected)
  })
})

describe("uploadServiceImageToCloudinary", () => {
  const signed: SignedServiceImageUpload = {
    cloudName: "minha-conta",
    apiKey: "123",
    timestamp: 1_796_000_000,
    signature: "assinatura",
    folder: "barbearia/servicos",
    allowedFormats: "jpg,png,webp,heic,heif",
    transformation: "c_limit,w_1600,h_1600",
  }
  const file = fakeFile("servico.webp", "image/webp")

  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    })

  it("manda arquivo e exatamente os parâmetros assinados para a conta certa", async () => {
    const fetchImpl = vi.fn(async () =>
      json(200, {
        secure_url:
          "https://res.cloudinary.com/minha-conta/image/upload/v1/barbearia/servicos/a.webp",
      }),
    )

    const result = await uploadServiceImageToCloudinary(
      file,
      signed,
      fetchImpl as unknown as typeof fetch,
    )

    expect(result).toEqual({
      ok: true,
      url: "https://res.cloudinary.com/minha-conta/image/upload/v1/barbearia/servicos/a.webp",
    })
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ]
    expect(url).toBe("https://api.cloudinary.com/v1_1/minha-conta/image/upload")
    expect(init.method).toBe("POST")
    const body = init.body as FormData
    expect(Object.fromEntries([...body.keys()].map((k) => [k, true]))).toEqual({
      file: true,
      api_key: true,
      timestamp: true,
      signature: true,
      folder: true,
      allowed_formats: true,
      transformation: true,
    })
    expect(body.get("timestamp")).toBe("1796000000")
    expect(body.get("folder")).toBe("barbearia/servicos")
    expect(body.get("allowed_formats")).toBe("jpg,png,webp,heic,heif")
    expect(body.get("transformation")).toBe("c_limit,w_1600,h_1600")
    expect(body.get("signature")).toBe("assinatura")
  })

  it("rede caída vira mensagem de conexão", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError("Failed to fetch")
    })
    const result = await uploadServiceImageToCloudinary(
      file,
      signed,
      fetchImpl as unknown as typeof fetch,
    )
    expect(result).toEqual({ ok: false, message: MESSAGES.network })
  })

  it("erro da Cloudinary vira mensagem em português", async () => {
    const fetchImpl = vi.fn(async () =>
      json(400, { error: { message: "Image file format gif not allowed" } }),
    )
    const result = await uploadServiceImageToCloudinary(
      file,
      signed,
      fetchImpl as unknown as typeof fetch,
    )
    expect(result).toEqual({ ok: false, message: MESSAGES.invalidFormat })
  })

  it("resposta sem JSON não quebra", async () => {
    const fetchImpl = vi.fn(
      async () => new Response("Bad Gateway", { status: 502 }),
    )
    const result = await uploadServiceImageToCloudinary(
      file,
      signed,
      fetchImpl as unknown as typeof fetch,
    )
    expect(result).toEqual({ ok: false, message: MESSAGES.generic })
  })

  it("200 sem secure_url é erro", async () => {
    const fetchImpl = vi.fn(async () => json(200, {}))
    const result = await uploadServiceImageToCloudinary(
      file,
      signed,
      fetchImpl as unknown as typeof fetch,
    )
    expect(result).toEqual({ ok: false, message: MESSAGES.generic })
  })
})
