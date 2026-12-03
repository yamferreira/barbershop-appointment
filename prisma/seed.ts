import { randomBytes } from "crypto"
import { PrismaClient } from "../app/generated/prisma"
import { SERVICE_CATALOG } from "./service-catalog"
console.log("Seed rodando")
const prisma = new PrismaClient()

const NOBRE_BARBEARIA = {
  name: "Nobre Barbearia",
  address:
    "R. Virgílio Martins de Oliveira, 438 - Centro, Francisco Morato - SP, 07901-020",
  phone: ["11913346096"],
  description: "Cortes de cabelo e barba com hora marcada.",
  // Campo obrigatório no schema, mas nenhuma tela o mostra: a logo é o
  // componente NobreLogo.
  imageUrl: "/nobre-simbolo.svg",
}

const BARBERS = ["Luiz", "TH"]

async function seedDatabase() {
  try {
    // Casa pela única barbearia existente, não pelo nome — senão, ao
    // renomear a marca, o seed cria uma barbearia nova em vez de
    // atualizar a que já existe.
    const existing = await prisma.barbershop.findFirst()

    const barbershop = existing
      ? await prisma.barbershop.update({
          where: { id: existing.id },
          data: NOBRE_BARBEARIA,
        })
      : await prisma.barbershop.create({ data: NOBRE_BARBEARIA })

    console.log("Nobre Barbearia:", barbershop)

    // Upsert por nome. `update` vazio de propósito: rodar o seed de novo nunca
    // regenera o `calendarToken` (nem reativa um barbeiro desativado à mão).
    // O token só é gerado aqui quando o barbeiro ainda não existe; em produção
    // quem cria Luiz e TH é a migração `add_barber`.
    for (const name of BARBERS) {
      await prisma.barber.upsert({
        where: { name },
        update: {},
        create: { name, calendarToken: randomBytes(32).toString("hex") },
        select: { id: true },
      })
    }
    console.log("Barbeiros garantidos:", BARBERS.join(", "))

    // Catálogo só num banco sem serviços. Com serviços, quem manda é o admin
    // (/admin/servicos) e, para trocar o catálogo inteiro,
    // scripts/update-services.ts: o seed nunca sobrescreve preço ou duração
    // editados pelo barbeiro.
    const serviceCount = await prisma.barbershopService.count({
      where: { barbershopId: barbershop.id },
    })
    if (serviceCount === 0) {
      await prisma.barbershopService.createMany({
        data: SERVICE_CATALOG.map((service, index) => ({
          barbershopId: barbershop.id,
          name: service.name,
          description: service.description,
          price: service.price,
          durationMinutes: service.durationMinutes,
          includedInOthers: service.includedInOthers,
          imageUrl: service.imageUrl ?? null,
          position: index + 1,
        })),
      })
      console.log("Catálogo criado:", SERVICE_CATALOG.length, "serviços")
    } else {
      console.log("Catálogo já existe, não alterado:", serviceCount, "serviços")
    }
  } catch (error) {
    console.error("Erro ao rodar o seed:", error)
  } finally {
    await prisma.$disconnect()
  }
}

seedDatabase()
