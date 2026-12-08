import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { v2 as cloudinary } from "cloudinary"
import { SERVICE_IMAGE_MESSAGES } from "@/app/_lib/service-image-file"

// `getServiceImageUploadSignature` e `saveService` com a foto enviada direto
// do navegador. Banco em memória (só o que estas actions usam) e Cloudinary
// sem rede: a assinatura é a do SDK de verdade, e o apagar é espionado.

const { requireBarbeiro, db, state } = vi.hoisted(() => {
  type Service = {
    id: string
    barbershopId: string
    name: string
    imageUrl: string | null
    position: number
    [key: string]: unknown
  }
  const state = {
    services: [] as Service[],
    failWrites: false,
    calls: [] as string[],
  }
  const barbershopService = {
    // Cópia, como o Prisma: a leitura não muda quando o registro é gravado.
    findUnique: async ({ where }: { where: { id: string } }) => {
      const found = state.services.find((s) => s.id === where.id)
      return found ? { ...found } : null
    },
    count: async ({ where }: { where: { imageUrl: string } }) =>
      state.services.filter((s) => s.imageUrl === where.imageUrl).length,
    aggregate: async () => ({
      _max: {
        position: Math.max(0, ...state.services.map((s) => s.position)),
      },
    }),
    update: async ({
      where,
      data,
    }: {
      where: { id: string }
      data: Partial<Service>
    }) => {
      state.calls.push("update")
      if (state.failWrites) throw new Error("banco fora")
      const found = state.services.find((s) => s.id === where.id)
      if (!found) throw new Error("não achou")
      Object.assign(found, data)
      return found
    },
    create: async ({ data }: { data: Omit<Service, "id"> }) => {
      state.calls.push("create")
      if (state.failWrites) throw new Error("banco fora")
      const created = { id: `s${state.services.length + 1}`, ...data }
      state.services.push(created as Service)
      return created
    },
  }
  const db = {
    barbershopService,
    barbershop: { findFirst: async () => ({ id: "shop" }) },
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({ $executeRaw: async () => 1, barbershopService }),
  }
  return {
    requireBarbeiro: vi.fn(async () => ({ user: { role: "BARBEIRO" } })),
    db,
    state,
  }
})

vi.mock("server-only", () => ({}))
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }))
vi.mock("@/app/_lib/auth", () => ({ requireBarbeiro }))
vi.mock("@/app/_lib/prisma", () => ({ db }))

const { getServiceImageUploadSignature, saveService } = await import(
  "./actions"
)

const CLOUD = "conta-teste"
const SECRET = "segredo-que-nao-sai-do-servidor"
const FOLDER = "barbearia/servicos"
const upload = (name: string) =>
  `https://res.cloudinary.com/${CLOUD}/image/upload/v1796000000/${FOLDER}/${name}.webp`

const destroy = vi.spyOn(cloudinary.uploader, "destroy")

beforeEach(() => {
  process.env.CLOUDINARY_CLOUD_NAME = CLOUD
  process.env.CLOUDINARY_API_KEY = "chave-publica"
  process.env.CLOUDINARY_API_SECRET = SECRET
  state.services = [
    {
      id: "corte",
      barbershopId: "shop",
      name: "Corte",
      imageUrl: upload("antiga"),
      position: 1,
    },
  ]
  state.failWrites = false
  state.calls = []
  requireBarbeiro.mockClear()
  requireBarbeiro.mockImplementation(async () => ({
    user: { role: "BARBEIRO" },
  }))
  destroy.mockReset()
  destroy.mockResolvedValue({ result: "ok" })
})

afterEach(() => {
  delete process.env.CLOUDINARY_CLOUD_NAME
  delete process.env.CLOUDINARY_API_KEY
  delete process.env.CLOUDINARY_API_SECRET
})

const form = (fields: Record<string, string>) => {
  const data = new FormData()
  const all = {
    name: "Corte e barba",
    description: "",
    price: "70",
    durationMinutes: "45",
    includedInOthers: "false",
    removeImage: "false",
    ...fields,
  }
  for (const [key, value] of Object.entries(all)) data.set(key, value)
  return data
}

const destroyedIds = () => destroy.mock.calls.map(([id]) => id)

describe("getServiceImageUploadSignature", () => {
  it("assina pasta, formatos e redução, sem devolver o secret", async () => {
    const before = Math.round(Date.now() / 1000)
    const result = await getServiceImageUploadSignature()

    expect(requireBarbeiro).toHaveBeenCalledTimes(1)
    if (!result.success) throw new Error(result.message)
    const { upload: signed } = result
    expect(signed).toMatchObject({
      cloudName: CLOUD,
      apiKey: "chave-publica",
      folder: FOLDER,
      allowedFormats: "jpg,png,webp,heic,heif",
      transformation: "c_limit,w_1600,h_1600",
    })
    expect(signed.timestamp).toBeGreaterThanOrEqual(before)
    expect(signed.timestamp).toBeLessThanOrEqual(before + 5)
    // A assinatura confere com o que a Cloudinary recalcula com o secret.
    expect(signed.signature).toBe(
      cloudinary.utils.api_sign_request(
        {
          timestamp: signed.timestamp,
          folder: signed.folder,
          allowed_formats: signed.allowedFormats,
          transformation: signed.transformation,
        },
        SECRET,
      ),
    )
    expect(JSON.stringify(result)).not.toContain(SECRET)
  })

  it("sem login de barbeiro, para antes de assinar", async () => {
    const sign = vi.spyOn(cloudinary.utils, "api_sign_request")
    requireBarbeiro.mockRejectedValueOnce(new Error("NEXT_REDIRECT"))

    await expect(getServiceImageUploadSignature()).rejects.toThrow(
      "NEXT_REDIRECT",
    )
    expect(sign).not.toHaveBeenCalled()
    sign.mockRestore()
  })

  it("sem credenciais, avisa em vez de assinar", async () => {
    delete process.env.CLOUDINARY_API_SECRET
    expect(await getServiceImageUploadSignature()).toEqual({
      success: false,
      message: SERVICE_IMAGE_MESSAGES.notConfigured,
    })
  })
})

describe("saveService com a foto enviada pelo navegador", () => {
  it("CRIAR serviço com foto grava a URL", async () => {
    const result = await saveService(form({ imageUrl: upload("nova") }))

    expect(result).toEqual({ success: true })
    expect(requireBarbeiro).toHaveBeenCalledTimes(1)
    const created = state.services.find((s) => s.name === "Corte e barba")
    expect(created?.imageUrl).toBe(upload("nova"))
    expect(created?.position).toBe(2)
    expect(destroy).not.toHaveBeenCalled()
  })

  it("CRIAR serviço sem foto grava sem foto", async () => {
    expect(await saveService(form({}))).toEqual({ success: true })
    const created = state.services.find((s) => s.name === "Corte e barba")
    expect(created?.imageUrl).toBe(null)
  })

  it("EDITAR com foto nova troca a URL e apaga a antiga", async () => {
    const result = await saveService(
      form({ id: "corte", imageUrl: upload("nova") }),
    )

    expect(result).toEqual({ success: true })
    expect(state.services[0].imageUrl).toBe(upload("nova"))
    expect(destroyedIds()).toEqual([`${FOLDER}/antiga`])
  })

  it("EDITAR sem foto nova mantém a foto", async () => {
    expect(await saveService(form({ id: "corte" }))).toEqual({
      success: true,
    })
    expect(state.services[0].imageUrl).toBe(upload("antiga"))
    expect(destroy).not.toHaveBeenCalled()
  })

  it("URL que não é de um envio nosso é recusada, sem gravar nem apagar", async () => {
    for (const url of [
      `https://res.cloudinary.com/outra/image/upload/v1/${FOLDER}/a.webp`,
      `https://res.cloudinary.com/${CLOUD}/image/upload/v1/outra/a.webp`,
      "https://example.com/a.webp",
    ]) {
      expect(await saveService(form({ imageUrl: url }))).toEqual({
        success: false,
        message: SERVICE_IMAGE_MESSAGES.invalidUrl,
      })
    }
    expect(state.calls).toEqual([])
    expect(destroy).not.toHaveBeenCalled()
  })

  it("campo inválido recusa e apaga a foto recém-enviada", async () => {
    const result = await saveService(
      form({ price: "abc", imageUrl: upload("nova") }),
    )

    expect(result.success).toBe(false)
    expect(state.calls).toEqual([])
    expect(destroyedIds()).toEqual([`${FOLDER}/nova`])
  })

  it("não apaga uma foto que já é de outro serviço", async () => {
    const result = await saveService(
      form({ price: "abc", imageUrl: upload("antiga") }),
    )
    expect(result.success).toBe(false)
    expect(destroy).not.toHaveBeenCalled()
  })

  it("serviço editado que sumiu apaga a foto recém-enviada", async () => {
    const result = await saveService(
      form({ id: "nao-existe", imageUrl: upload("nova") }),
    )
    expect(result).toEqual({
      success: false,
      message: "Serviço não encontrado. Atualize a página.",
    })
    expect(destroyedIds()).toEqual([`${FOLDER}/nova`])
  })

  it("falha ao gravar apaga a foto recém-enviada e repassa o erro", async () => {
    state.failWrites = true
    await expect(
      saveService(form({ imageUrl: upload("nova") })),
    ).rejects.toThrow("banco fora")
    expect(destroyedIds()).toEqual([`${FOLDER}/nova`])
  })

  it("sem login de barbeiro, para antes de tudo", async () => {
    requireBarbeiro.mockRejectedValueOnce(new Error("NEXT_REDIRECT"))
    await expect(
      saveService(form({ imageUrl: upload("nova") })),
    ).rejects.toThrow("NEXT_REDIRECT")
    expect(state.calls).toEqual([])
    expect(destroy).not.toHaveBeenCalled()
  })
})
