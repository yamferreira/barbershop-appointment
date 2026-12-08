/**
 * Regras da foto de serviço, compartilhadas entre o navegador (que reduz a
 * foto e a envia direto para a Cloudinary) e o servidor (que assina o envio e
 * confere a URL antes de gravar).
 */

/** Lado maior da foto reduzida no navegador. */
export const SERVICE_IMAGE_MAX_SIDE = 1200

/** Qualidade do JPEG/WebP gerado no navegador. */
export const SERVICE_IMAGE_QUALITY = 0.8

/**
 * Limite da foto reduzida no navegador. Com 1200 px e qualidade 0,8 ela fica
 * bem abaixo disso; passar daqui indica algo errado na conversão.
 */
export const MAX_RESIZED_IMAGE_BYTES = 2 * 1024 * 1024

/**
 * Limite da foto original quando o navegador não consegue reduzi-la (HEIC no
 * Android ou no computador) e ela vai inteira para a Cloudinary, que converte.
 * É o limite de arquivo do plano gratuito da Cloudinary.
 */
export const MAX_ORIGINAL_IMAGE_BYTES = 10 * 1024 * 1024

/**
 * Lado maior guardado na Cloudinary. A transformação de entrada, assinada no
 * servidor, reduz o que chegar acima disso, inclusive o HEIC original.
 */
export const SERVICE_IMAGE_STORED_MAX_SIDE = 1600

/** Formatos que a Cloudinary aceita neste envio (assinados no servidor). */
export const SERVICE_IMAGE_FORMATS = [
  "jpg",
  "png",
  "webp",
  "heic",
  "heif",
] as const

/**
 * `accept` do campo de arquivo. `image/*` faz o celular oferecer câmera e
 * galeria; as extensões cobrem o HEIC do iPhone em navegador que não o
 * reconhece pelo tipo.
 */
export const SERVICE_IMAGE_ACCEPT = "image/*,.heic,.heif"

export type ServiceImageKind = "jpeg" | "png" | "webp" | "heic"

const KIND_BY_MIME: Record<string, ServiceImageKind> = {
  "image/jpeg": "jpeg",
  "image/jpg": "jpeg",
  "image/pjpeg": "jpeg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
  "image/heif": "heic",
  "image/heic-sequence": "heic",
  "image/heif-sequence": "heic",
}

const KIND_BY_EXTENSION: Record<string, ServiceImageKind> = {
  jpg: "jpeg",
  jpeg: "jpeg",
  png: "png",
  webp: "webp",
  heic: "heic",
  heif: "heic",
}

/**
 * Tipo da foto escolhida, pelo `type` do arquivo ou, se ele vier vazio (o
 * que acontece com HEIC em alguns navegadores), pela extensão. Serve só para
 * a mensagem e para decidir o caminho no navegador: quem barra formato de
 * verdade é a Cloudinary, com a lista assinada no servidor.
 */
export const getServiceImageKind = (file: {
  name: string
  type: string
}): ServiceImageKind | null => {
  const byMime = KIND_BY_MIME[file.type.toLowerCase()]
  if (byMime) return byMime
  if (file.type && file.type !== "application/octet-stream") return null
  const extension = file.name.toLowerCase().split(".").pop() ?? ""
  return KIND_BY_EXTENSION[extension] ?? null
}

export const SERVICE_IMAGE_MESSAGES = {
  invalidFormat: "Formato não aceito. Envie uma foto JPEG, PNG, WebP ou HEIC.",
  unreadable:
    "Não foi possível ler essa foto. Tente outra ou tire um print dela e envie o print.",
  tooLarge: "A foto é grande demais (máximo de 10 MB). Escolha outra.",
  network:
    "Falha de conexão ao enviar a foto. Confira a internet e tente de novo.",
  notConfigured:
    "O envio de fotos não está configurado no servidor. Salve sem foto por enquanto.",
  rejected: "A Cloudinary recusou a foto. Tente outra.",
  authorization:
    "Não foi possível autorizar o envio da foto. Feche, abra o formulário e tente de novo.",
  generic: "Não foi possível enviar a foto agora. Tente de novo.",
  invalidUrl: "Foto inválida. Escolha a foto de novo.",
} as const
