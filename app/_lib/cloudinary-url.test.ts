import { describe, expect, it } from "vitest"
import {
  getCloudinaryPublicId,
  isServiceImageUploadUrl,
} from "./cloudinary-url"

const CLOUD = "minha-conta"
const FOLDER = "barbearia/servicos"
const FORMATS = ["jpg", "png", "webp", "heic", "heif"]
const base = `https://res.cloudinary.com/${CLOUD}/image/upload`

const check = (url: string) =>
  isServiceImageUploadUrl(url, CLOUD, FOLDER, FORMATS)

describe("isServiceImageUploadUrl", () => {
  it.each([
    `${base}/v1796000000/${FOLDER}/abc123.webp`,
    `${base}/v1796000000/${FOLDER}/abc_def-1.jpg`,
    `${base}/v1796000000/${FOLDER}/IMG.HEIC`,
  ])("aceita %s", (url) => {
    expect(check(url)).toBe(true)
  })

  it.each([
    [
      "outra conta",
      `https://res.cloudinary.com/outra/image/upload/v1/${FOLDER}/a.jpg`,
    ],
    ["outra pasta", `${base}/v1/outra/pasta/a.jpg`],
    ["pasta parecida", `${base}/v1/barbearia/servicos-x/a.jpg`],
    ["fora da pasta com ..", `${base}/v1/${FOLDER}/../a.jpg`],
    ["sem versão", `${base}/${FOLDER}/a.jpg`],
    ["com transformação", `${base}/c_fill,w_10/v1/${FOLDER}/a.jpg`],
    ["formato não aceito", `${base}/v1/${FOLDER}/a.gif`],
    [
      "http",
      `http://res.cloudinary.com/${CLOUD}/image/upload/v1/${FOLDER}/a.jpg`,
    ],
    ["com parâmetros", `${base}/v1/${FOLDER}/a.jpg?x=1`],
    [
      "outro host",
      `https://example.com/${CLOUD}/image/upload/v1/${FOLDER}/a.jpg`,
    ],
    [
      "vídeo",
      `https://res.cloudinary.com/${CLOUD}/video/upload/v1/${FOLDER}/a.jpg`,
    ],
    ["não é URL", "barbearia/servicos/a.jpg"],
  ])("recusa %s", (_, url) => {
    expect(check(url)).toBe(false)
  })

  it("a URL aceita tem o public_id que o apagar encontra", () => {
    expect(
      getCloudinaryPublicId(`${base}/v1796000000/${FOLDER}/abc.webp`, CLOUD),
    ).toBe(`${FOLDER}/abc`)
  })
})
