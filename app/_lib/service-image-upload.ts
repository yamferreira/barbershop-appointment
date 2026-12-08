import {
  getServiceImageKind,
  MAX_ORIGINAL_IMAGE_BYTES,
  MAX_RESIZED_IMAGE_BYTES,
  SERVICE_IMAGE_MESSAGES as MESSAGES,
} from "./service-image-file"

/**
 * Envio da foto de serviço do navegador direto para a Cloudinary, sem passar
 * pela função da Vercel (limite de ~4,5 MB por requisição). O servidor só
 * assina os parâmetros; o API secret nunca sai de lá.
 *
 * Sem dependência de DOM aqui: a redução da foto entra como função, para os
 * testes rodarem em Node.
 */

/** Parâmetros assinados pelo servidor. Os nomes seguem a API da Cloudinary. */
export interface SignedServiceImageUpload {
  cloudName: string
  apiKey: string
  timestamp: number
  signature: string
  folder: string
  allowedFormats: string
  transformation: string
}

export type PrepareResult =
  | { ok: true; file: File; resized: boolean }
  | { ok: false; message: string }

/**
 * Decide o que enviar:
 * - formato fora da lista: erro, sem tentar ler;
 * - o navegador conseguiu reduzir: envia a foto reduzida;
 * - não conseguiu e é HEIC: envia o original, que a Cloudinary converte e
 *   reduz (até 10 MB);
 * - não conseguiu e não é HEIC: erro de leitura.
 */
export const prepareServiceImage = async (
  file: File,
  resize: (file: File) => Promise<File | null>,
): Promise<PrepareResult> => {
  const kind = getServiceImageKind(file)
  if (!kind) return { ok: false, message: MESSAGES.invalidFormat }

  let resized: File | null = null
  try {
    resized = await resize(file)
  } catch {
    resized = null
  }

  if (resized) {
    if (resized.size > MAX_RESIZED_IMAGE_BYTES) {
      return { ok: false, message: MESSAGES.tooLarge }
    }
    return { ok: true, file: resized, resized: true }
  }

  if (kind === "heic") {
    if (file.size > MAX_ORIGINAL_IMAGE_BYTES) {
      return { ok: false, message: MESSAGES.tooLarge }
    }
    return { ok: true, file, resized: false }
  }

  return { ok: false, message: MESSAGES.unreadable }
}

/** Mensagem em português para a resposta de erro da Cloudinary. */
export const describeCloudinaryError = (
  status: number,
  message: string | undefined,
) => {
  const text = (message ?? "").toLowerCase()
  if (text.includes("file size too large") || status === 413) {
    return MESSAGES.tooLarge
  }
  if (text.includes("format") && text.includes("not allowed")) {
    return MESSAGES.invalidFormat
  }
  if (text.includes("invalid image file")) return MESSAGES.unreadable
  if (
    status === 401 ||
    text.includes("signature") ||
    text.includes("stale request") ||
    text.includes("api_key")
  ) {
    return MESSAGES.authorization
  }
  if (status >= 400 && status < 500) return MESSAGES.rejected
  return MESSAGES.generic
}

export type UploadResult =
  | { ok: true; url: string }
  | { ok: false; message: string }

/** Envia para a Cloudinary com os parâmetros assinados. */
export const uploadServiceImageToCloudinary = async (
  file: File,
  signed: SignedServiceImageUpload,
  fetchImpl: typeof fetch = fetch,
): Promise<UploadResult> => {
  const body = new FormData()
  body.set("file", file)
  body.set("api_key", signed.apiKey)
  body.set("timestamp", String(signed.timestamp))
  body.set("signature", signed.signature)
  body.set("folder", signed.folder)
  body.set("allowed_formats", signed.allowedFormats)
  body.set("transformation", signed.transformation)

  let response: Response
  try {
    response = await fetchImpl(
      `https://api.cloudinary.com/v1_1/${encodeURIComponent(signed.cloudName)}/image/upload`,
      { method: "POST", body },
    )
  } catch {
    return { ok: false, message: MESSAGES.network }
  }

  let payload: { secure_url?: unknown; error?: { message?: string } } = {}
  try {
    payload = await response.json()
  } catch {
    // Corpo vazio ou não-JSON: fica a mensagem pelo status.
  }

  if (!response.ok) {
    return {
      ok: false,
      message: describeCloudinaryError(response.status, payload.error?.message),
    }
  }
  if (typeof payload.secure_url !== "string") {
    return { ok: false, message: MESSAGES.generic }
  }
  return { ok: true, url: payload.secure_url }
}
