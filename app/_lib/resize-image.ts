import {
  SERVICE_IMAGE_MAX_SIDE,
  SERVICE_IMAGE_QUALITY,
} from "./service-image-file"

type Decoded = {
  source: CanvasImageSource
  width: number
  height: number
  release: () => void
}

/**
 * Decodifica a foto tentando, em ordem:
 * 1. `createImageBitmap` com `imageOrientation: "from-image"` (respeita a
 *    rotação EXIF). O valor `"from-image"` é de 2023: navegador anterior
 *    recusa a chamada com TypeError, em vez de ignorar a opção;
 * 2. `createImageBitmap` sem opções;
 * 3. `<img>`, que todo navegador tem e que, nos atuais, também aplica a
 *    rotação EXIF.
 * Devolve null se nenhum conseguir (HEIC fora do Safari, arquivo corrompido).
 */
const decodeImage = async (file: File): Promise<Decoded | null> => {
  if (typeof createImageBitmap === "function") {
    for (const options of [
      { imageOrientation: "from-image" } as ImageBitmapOptions,
      undefined,
    ]) {
      try {
        const bitmap = await createImageBitmap(file, options)
        return {
          source: bitmap,
          width: bitmap.width,
          height: bitmap.height,
          release: () => bitmap.close(),
        }
      } catch {
        // Tenta o próximo.
      }
    }
  }

  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.decoding = "async"
    image.src = url
    await image.decode()
    if (!image.naturalWidth || !image.naturalHeight) {
      URL.revokeObjectURL(url)
      return null
    }
    return {
      source: image,
      width: image.naturalWidth,
      height: image.naturalHeight,
      release: () => URL.revokeObjectURL(url),
    }
  } catch {
    URL.revokeObjectURL(url)
    return null
  }
}

const toBlob = (canvas: HTMLCanvasElement, type: string) =>
  new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, type, SERVICE_IMAGE_QUALITY),
  )

/**
 * Reduz a foto no navegador antes do envio: lado maior em até 1200 px, em
 * WebP (ou JPEG, se o navegador não gerar WebP; o Safari devolve PNG em
 * silêncio). Foto de celular tem 3 a 12 MB e não precisa sair do aparelho
 * assim.
 *
 * Devolve null quando o navegador não consegue ler a foto; quem chama decide
 * se envia o original (HEIC) ou mostra erro.
 */
export const resizeImageForUpload = async (
  file: File,
): Promise<File | null> => {
  const decoded = await decodeImage(file)
  if (!decoded) return null

  try {
    const scale = Math.min(
      1,
      SERVICE_IMAGE_MAX_SIDE / Math.max(decoded.width, decoded.height),
    )
    const width = Math.max(1, Math.round(decoded.width * scale))
    const height = Math.max(1, Math.round(decoded.height * scale))

    const canvas = document.createElement("canvas")
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext("2d")
    if (!context) return null
    context.drawImage(decoded.source, 0, 0, width, height)

    let blob = await toBlob(canvas, "image/webp")
    let extension = "webp"
    if (!blob || blob.type !== "image/webp") {
      blob = await toBlob(canvas, "image/jpeg")
      extension = "jpg"
    }
    if (!blob || blob.size === 0) return null

    return new File([blob], `servico.${extension}`, { type: blob.type })
  } finally {
    decoded.release()
  }
}
