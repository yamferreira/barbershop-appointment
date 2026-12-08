import "server-only"

import { v2 as cloudinary } from "cloudinary"
import {
  getCloudinaryPublicId,
  isServiceImageUploadUrl,
} from "./cloudinary-url"
import {
  SERVICE_IMAGE_FORMATS,
  SERVICE_IMAGE_STORED_MAX_SIDE,
} from "./service-image-file"
import type { SignedServiceImageUpload } from "./service-image-upload"

/** Pasta das fotos de serviço na conta. Só o que está aqui é apagado. */
export const SERVICE_IMAGE_FOLDER = "barbearia/servicos"

/**
 * Credenciais da Cloudinary, ou null se faltar alguma. Sem elas o resto do
 * cadastro continua funcionando: só o envio de foto fica indisponível, com
 * aviso na tela.
 */
const getConfig = () => {
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME?.trim()
  const apiKey = process.env.CLOUDINARY_API_KEY?.trim()
  const apiSecret = process.env.CLOUDINARY_API_SECRET?.trim()
  if (!cloudName || !apiKey || !apiSecret) return null
  return { cloudName, apiKey, apiSecret }
}

export const isCloudinaryConfigured = () => getConfig() !== null

const configure = () => {
  const config = getConfig()
  if (!config) return null
  cloudinary.config({
    cloud_name: config.cloudName,
    api_key: config.apiKey,
    api_secret: config.apiSecret,
    secure: true,
  })
  return config
}

/**
 * Assina um envio direto do navegador para a Cloudinary. Os parâmetros
 * assinados não podem ser trocados pelo navegador (a Cloudinary recusa a
 * assinatura), então são eles que limitam o envio:
 * - `folder`: só a pasta das fotos de serviço;
 * - `allowed_formats`: JPEG, PNG, WebP e HEIC/HEIF (a Cloudinary converte na
 *   entrega, com `f_auto`);
 * - `transformation`: transformação de entrada que reduz o lado maior para
 *   1600 px antes de guardar, inclusive o HEIC enviado inteiro.
 * O tamanho em bytes fica no limite de arquivo da conta (a API de upload não
 * tem limite por envio) e na checagem do navegador.
 *
 * Vale por 1 hora (regra da Cloudinary para `timestamp`). Devolve null sem
 * credenciais. Só a chave pública (`api_key`) vai junto; o secret, nunca.
 */
export const signServiceImageUpload = (): SignedServiceImageUpload | null => {
  const config = getConfig()
  if (!config) return null

  const params = {
    timestamp: Math.round(Date.now() / 1000),
    folder: SERVICE_IMAGE_FOLDER,
    allowed_formats: SERVICE_IMAGE_FORMATS.join(","),
    transformation: `c_limit,w_${SERVICE_IMAGE_STORED_MAX_SIDE},h_${SERVICE_IMAGE_STORED_MAX_SIDE}`,
  }
  const signature = cloudinary.utils.api_sign_request(params, config.apiSecret)

  return {
    cloudName: config.cloudName,
    apiKey: config.apiKey,
    timestamp: params.timestamp,
    signature,
    folder: params.folder,
    allowedFormats: params.allowed_formats,
    transformation: params.transformation,
  }
}

/**
 * A URL veio de um envio assinado desta conta, para a pasta de serviços e
 * num formato aceito. Sem credenciais, nenhuma URL passa.
 */
export const isOwnServiceImageUrl = (url: string) => {
  const config = getConfig()
  if (!config) return false
  return isServiceImageUploadUrl(
    url,
    config.cloudName,
    SERVICE_IMAGE_FOLDER,
    SERVICE_IMAGE_FORMATS,
  )
}

/**
 * Apaga a foto antiga de um serviço, se ela for desta conta e desta pasta.
 * URLs de outro lugar (utfs.io, arquivos em /public) ficam intactas.
 *
 * Nunca lança: a foto antiga sobrando na Cloudinary não pode desfazer um
 * cadastro que já foi salvo. A falha fica no log.
 */
export const deleteServiceImage = async (url: string | null | undefined) => {
  if (!url) return
  const config = configure()
  if (!config) return

  const publicId = getCloudinaryPublicId(url, config.cloudName)
  if (!publicId || !publicId.startsWith(`${SERVICE_IMAGE_FOLDER}/`)) return

  try {
    await cloudinary.uploader.destroy(publicId, {
      resource_type: "image",
      invalidate: true,
    })
  } catch (error) {
    console.error("Falha ao apagar foto antiga na Cloudinary", publicId, error)
  }
}
