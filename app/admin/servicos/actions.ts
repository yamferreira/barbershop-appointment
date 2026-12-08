"use server"

import { revalidatePath } from "next/cache"
import { z } from "zod"
import { Prisma } from "@/app/generated/prisma"
import { requireBarbeiro } from "@/app/_lib/auth"
import {
  deleteServiceImage,
  isOwnServiceImageUrl,
  signServiceImageUpload,
} from "@/app/_lib/cloudinary"
import { db } from "@/app/_lib/prisma"
import { SERVICE_IMAGE_MESSAGES } from "@/app/_lib/service-image-file"
import type { SignedServiceImageUpload } from "@/app/_lib/service-image-upload"

type ActionResult = { success: true } | { success: false; message: string }

const NOT_FOUND = "Serviço não encontrado. Atualize a página."
const HAS_BOOKINGS =
  "Esse serviço já tem agendamentos e não pode ser apagado. Desative para tirá-lo da tela do cliente."

/**
 * Advisory lock do catálogo de uma barbearia, para criar e reordenar sem duas
 * operações lerem a mesma posição. Espaço 3 (1 = telefone e 2 = conta, em
 * createBooking). É por transação, então funciona atrás do PgBouncer.
 */
const lockCatalog = (tx: Prisma.TransactionClient, barbershopId: string) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(3, hashtext(${barbershopId}))`

/**
 * Tudo o que mostra serviço depende do catálogo (home, página da barbearia,
 * listas do admin), então a revalidação é do layout inteiro.
 */
const revalidateCatalog = () => revalidatePath("/", "layout")

const isKnownError = (error: unknown, code: string) =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === code

/** "45", "45,5", "45,50", "1.234,56" ou "45.50" → "45.50". */
const parsePrice = (raw: string) => {
  const compact = raw.replace(/\s|R\$/g, "")
  const normalized = compact.includes(",")
    ? compact.replace(/\./g, "").replace(",", ".")
    : compact
  return /^\d{1,4}(\.\d{1,2})?$/.test(normalized) ? normalized : null
}

const serviceSchema = z.object({
  id: z.string().min(1).optional(),
  name: z
    .string()
    .trim()
    .min(1, "Informe o nome do serviço.")
    .max(60, "O nome pode ter até 60 caracteres."),
  description: z
    .string()
    .trim()
    .max(200, "A descrição pode ter até 200 caracteres."),
  price: z.string().transform((value, ctx) => {
    const price = parsePrice(value)
    if (price === null) {
      ctx.addIssue({
        code: "custom",
        message: "Preço inválido. Use só números, como 45 ou 45,90.",
      })
      return z.NEVER
    }
    return price
  }),
  durationMinutes: z.coerce
    .number({ error: "Informe a duração em minutos." })
    .int("A duração precisa ser em minutos inteiros.")
    .min(5, "A duração mínima é 5 minutos.")
    // Todo início de agendamento cai em múltiplo de 5, e o fim de um
    // agendamento vira início oferecido: duração fora disso geraria um
    // horário que o servidor recusa.
    .multipleOf(
      5,
      "A duração precisa ser múltiplo de 5 minutos (5, 10, 15...).",
    )
    .max(240, "A duração máxima é 240 minutos."),
  includedInOthers: z.boolean(),
  removeImage: z.boolean(),
})

const readText = (formData: FormData, key: string) => {
  const value = formData.get(key)
  return typeof value === "string" ? value : ""
}

/**
 * Apaga uma foto recém-enviada que não vai ser gravada. Só se for da nossa
 * pasta e nenhum serviço a usar: uma URL reenviada que já é a foto de um
 * serviço fica onde está.
 */
const discardUpload = async (url: string | undefined) => {
  if (!url || !isOwnServiceImageUrl(url)) return
  const inUse = await db.barbershopService.count({ where: { imageUrl: url } })
  if (inUse === 0) await deleteServiceImage(url)
}

/**
 * Assinatura para o navegador enviar a foto direto para a Cloudinary, sem a
 * foto passar por aqui (a função da Vercel aceita até ~4,5 MB por requisição,
 * e foto de celular passa disso). Pasta, formatos e redução de tamanho vão
 * assinados; o API secret fica no servidor.
 */
export const getServiceImageUploadSignature = async (): Promise<
  | { success: true; upload: SignedServiceImageUpload }
  | { success: false; message: string }
> => {
  await requireBarbeiro()

  const upload = signServiceImageUpload()
  if (!upload) {
    return { success: false, message: SERVICE_IMAGE_MESSAGES.notConfigured }
  }
  return { success: true, upload }
}

/**
 * Cria (sem `id`) ou edita (com `id`) um serviço. A foto nova, quando vem, já
 * foi enviada pelo navegador direto para a Cloudinary com a assinatura de
 * `getServiceImageUploadSignature`; aqui chega só a URL (`imageUrl`), que é
 * conferida antes de gravar.
 *
 * Toda saída sem gravar apaga a foto recém-enviada (só se for da nossa pasta),
 * para não deixar arquivo solto na Cloudinary. Se gravar e a foto mudou, a
 * antiga é apagada.
 */
export const saveService = async (
  formData: FormData,
): Promise<ActionResult> => {
  await requireBarbeiro()

  // URL que não é de um envio nosso não é gravada nem apagada: não é nossa.
  const uploadedUrl = readText(formData, "imageUrl") || undefined
  if (uploadedUrl !== undefined && !isOwnServiceImageUrl(uploadedUrl)) {
    return { success: false, message: SERVICE_IMAGE_MESSAGES.invalidUrl }
  }
  const fail = async (message: string): Promise<ActionResult> => {
    await discardUpload(uploadedUrl)
    return { success: false, message }
  }

  const parsed = serviceSchema.safeParse({
    id: readText(formData, "id") || undefined,
    name: readText(formData, "name"),
    description: readText(formData, "description"),
    price: readText(formData, "price"),
    durationMinutes: readText(formData, "durationMinutes"),
    includedInOthers: readText(formData, "includedInOthers") === "true",
    removeImage: readText(formData, "removeImage") === "true",
  })
  if (!parsed.success) {
    return fail(parsed.error.issues[0].message)
  }
  const { id, removeImage, ...fields } = parsed.data

  const existing = id
    ? await db.barbershopService.findUnique({
        where: { id },
        select: { imageUrl: true },
      })
    : null
  if (id && !existing) {
    return fail(NOT_FOUND)
  }

  // Serviço novo vai para a barbearia (o app tem uma só, como na home).
  let barbershopId: string | undefined
  if (!id) {
    const barbershop = await db.barbershop.findFirst({ select: { id: true } })
    if (!barbershop) {
      return fail("Nenhuma barbearia cadastrada.")
    }
    barbershopId = barbershop.id
  }

  // `undefined` = foto não mexida; `null` = removida; string = nova.
  const nextImageUrl =
    uploadedUrl !== undefined ? uploadedUrl : removeImage ? null : undefined

  try {
    if (id) {
      await db.barbershopService.update({
        where: { id },
        data: {
          ...fields,
          ...(nextImageUrl !== undefined && { imageUrl: nextImageUrl }),
        },
      })
    } else if (barbershopId) {
      await db.$transaction(async (tx) => {
        await lockCatalog(tx, barbershopId)
        const last = await tx.barbershopService.aggregate({
          where: { barbershopId },
          _max: { position: true },
        })
        await tx.barbershopService.create({
          data: {
            ...fields,
            barbershopId,
            imageUrl: nextImageUrl ?? null,
            // Serviço novo entra no fim da lista.
            position: (last._max.position ?? 0) + 1,
          },
        })
      })
    }
  } catch (error) {
    if (isKnownError(error, "P2025")) {
      return fail(NOT_FOUND)
    }
    await discardUpload(uploadedUrl)
    throw error
  }

  if (
    nextImageUrl !== undefined &&
    existing?.imageUrl &&
    existing.imageUrl !== nextImageUrl
  ) {
    await deleteServiceImage(existing.imageUrl)
  }

  revalidateCatalog()
  return { success: true }
}

/**
 * Ativa ou desativa. Inativo some da tela do cliente e é recusado pelo
 * createBooking, mas os agendamentos que já existem continuam intactos.
 */
export const setServiceActive = async (
  id: string,
  active: boolean,
): Promise<ActionResult> => {
  await requireBarbeiro()

  if (typeof id !== "string" || typeof active !== "boolean") {
    return { success: false, message: NOT_FOUND }
  }

  try {
    await db.barbershopService.update({ where: { id }, data: { active } })
  } catch (error) {
    if (isKnownError(error, "P2025")) {
      return { success: false, message: NOT_FOUND }
    }
    throw error
  }

  revalidateCatalog()
  return { success: true }
}

/**
 * Troca o serviço de lugar com o vizinho de cima ou de baixo. A lista do
 * admin inclui os inativos, então a troca também: a posição de um inativo é
 * guardada para quando ele voltar.
 */
export const moveService = async (
  id: string,
  direction: "up" | "down",
): Promise<ActionResult> => {
  await requireBarbeiro()

  if (typeof id !== "string" || (direction !== "up" && direction !== "down")) {
    return { success: false, message: NOT_FOUND }
  }

  const found = await db.barbershopService.findUnique({
    where: { id },
    select: { barbershopId: true },
  })
  if (!found) {
    return { success: false, message: NOT_FOUND }
  }

  const moved = await db.$transaction(async (tx) => {
    await lockCatalog(tx, found.barbershopId)

    // Relido depois do lock: a posição pode ter mudado enquanto esperava.
    const current = await tx.barbershopService.findUnique({
      where: { id },
      select: { position: true },
    })
    if (!current) return false

    const neighbor = await tx.barbershopService.findFirst({
      where: {
        barbershopId: found.barbershopId,
        position:
          direction === "up"
            ? { lt: current.position }
            : { gt: current.position },
      },
      orderBy: { position: direction === "up" ? "desc" : "asc" },
      select: { id: true, position: true },
    })
    // Já está na ponta: nada a fazer, e não é erro.
    if (!neighbor) return true

    await tx.barbershopService.update({
      where: { id },
      data: { position: neighbor.position },
    })
    await tx.barbershopService.update({
      where: { id: neighbor.id },
      data: { position: current.position },
    })
    return true
  })

  if (!moved) {
    return { success: false, message: NOT_FOUND }
  }

  revalidateCatalog()
  return { success: true }
}

/**
 * Apaga de vez, só quando nenhum agendamento usa o serviço (nem na relação
 * antiga `Booking.serviceId`, nem na junção `BookingService`). A contagem é
 * para a mensagem; quem garante é a FK, que vira P2003 se um agendamento
 * entrar entre a contagem e o delete.
 */
export const deleteService = async (id: string): Promise<ActionResult> => {
  await requireBarbeiro()

  if (typeof id !== "string") {
    return { success: false, message: NOT_FOUND }
  }

  const service = await db.barbershopService.findUnique({
    where: { id },
    select: {
      imageUrl: true,
      _count: { select: { bookings: true, bookingServices: true } },
    },
  })
  if (!service) {
    return { success: false, message: NOT_FOUND }
  }
  if (service._count.bookings > 0 || service._count.bookingServices > 0) {
    return { success: false, message: HAS_BOOKINGS }
  }

  try {
    await db.barbershopService.delete({ where: { id } })
  } catch (error) {
    if (isKnownError(error, "P2003")) {
      return { success: false, message: HAS_BOOKINGS }
    }
    if (isKnownError(error, "P2025")) {
      return { success: false, message: NOT_FOUND }
    }
    throw error
  }

  await deleteServiceImage(service.imageUrl)

  revalidateCatalog()
  return { success: true }
}
