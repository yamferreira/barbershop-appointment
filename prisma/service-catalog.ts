/**
 * Catálogo de serviços do Luiz, na ordem de exibição (`position` = índice + 1).
 * Fonte única para `scripts/update-services.ts` (atualiza o banco) e para
 * `prisma/seed.ts` (banco novo, vazio).
 *
 * `durationMinutes` é o tempo quando o serviço é o único ou quando soma tempo.
 * `includedInOthers` = "não soma tempo quando combinado com outros serviços"
 * (ver `calculateBookingTotals` em app/_lib/booking-totals.ts).
 */
export interface CatalogService {
  name: string
  /** Nomes antigos que identificam o mesmo serviço no banco. */
  aliases?: string[]
  price: number
  durationMinutes: number
  includedInOthers: boolean
  /** Usada só ao criar; um serviço existente mantém a descrição atual. */
  description: string
  /** Caminho em /public. Ausente = mantém a foto atual. */
  imageUrl?: string
}

export const SERVICE_CATALOG: CatalogService[] = [
  {
    name: "Corte",
    aliases: ["Corte de Cabelo"],
    price: 45,
    durationMinutes: 30,
    includedInOthers: false,
    description: "Corte de cabelo masculino.",
  },
  {
    name: "Barba",
    price: 35,
    durationMinutes: 30,
    includedInOthers: false,
    description: "Barba feita com toalha quente e acabamento na navalha.",
  },
  {
    name: "Cavanhaque",
    price: 25,
    durationMinutes: 20,
    includedInOthers: false,
    description: "Desenho e acabamento do cavanhaque.",
    imageUrl: "/services/cavanhaque.jpg",
  },
  {
    name: "Sobrancelha",
    price: 10,
    durationMinutes: 5,
    includedInOthers: true,
    description: "Limpeza e desenho da sobrancelha.",
  },
  {
    name: "Relaxamento",
    price: 30,
    durationMinutes: 10,
    includedInOthers: true,
    description: "Relaxamento capilar para reduzir o volume dos fios.",
    imageUrl: "/services/relaxamento.jpg",
  },
  {
    name: "Progressiva",
    price: 70,
    durationMinutes: 40,
    includedInOthers: false,
    description: "Alisamento progressivo para fios alinhados e sem frizz.",
    // Sem foto por enquanto: o card mostra o ícone padrão até o Luiz enviar
    // uma em /admin/servicos.
  },
  {
    name: "Hidratação",
    price: 20,
    durationMinutes: 10,
    includedInOthers: true,
    description: "Hidratação dos fios.",
    imageUrl: "/services/hidratacao.jpg",
  },
]

/**
 * Serviços que saem da home mas continuam no banco (active = false): há
 * agendamentos antigos apontando para eles.
 */
export const DEACTIVATED_SERVICES = ["Massagem", "Pézinho"]

/** Comparação de nomes sem acento, caixa ou espaços nas pontas. */
export const normalizeServiceName = (name: string) =>
  name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase()
