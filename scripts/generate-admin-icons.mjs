/**
 * Gera os ícones do app do painel (PWA de /admin) a partir do símbolo da
 * marca (public/nobre-simbolo.svg): símbolo dourado sobre o verde da marca.
 *
 *   node scripts/generate-admin-icons.mjs
 *
 * Saída (commitada; rode de novo só se o símbolo mudar):
 * - public/admin-icons/icon-192.png e icon-512.png: ícones do manifest. O
 *   símbolo ocupa 56% da altura, dentro da zona segura dos ícones
 *   "maskable" (o Android recorta em círculo ou gota), então o mesmo arquivo
 *   serve para os dois usos;
 * - app/admin/apple-icon.png (180x180): ícone da Tela de Início do iPhone,
 *   só nas páginas de /admin (convenção de arquivo do Next no segmento);
 * - public/admin-icons/badge-96.png: silhueta branca em fundo transparente,
 *   o ícone pequeno da barra de status do Android (que usa só o alfa).
 */
import { mkdir, readFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import sharp from "sharp"

const root = join(dirname(fileURLToPath(import.meta.url)), "..")
const MOSS = "#1E2A1C"

const symbol = await readFile(join(root, "public/nobre-simbolo.svg"), "utf8")
const viewBox = symbol.match(/viewBox="([^"]+)"/)?.[1]
const inner = symbol
  .replace(/^[\s\S]*?<svg[^>]*>/, "")
  .replace(/<\/svg>\s*$/, "")
if (!viewBox || !inner.includes("<path")) {
  throw new Error("Símbolo da marca em formato inesperado.")
}
const [, , vbWidth, vbHeight] = viewBox.split(/\s+/).map(Number)

/** SVG quadrado com o símbolo centralizado, a `scale` da altura do lado. */
const composeSvg = ({ size, scale, background, monochrome = false }) => {
  const height = size * scale
  const width = (height * vbWidth) / vbHeight
  const x = (size - width) / 2
  const y = (size - height) / 2
  const content = monochrome
    ? inner
        .replace(/<defs>[\s\S]*?<\/defs>/, "")
        .replace(/url\(#g\)/g, "#FFFFFF")
    : inner
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">` +
      (background
        ? `<rect width="${size}" height="${size}" fill="${background}"/>`
        : "") +
      `<svg x="${x}" y="${y}" width="${width}" height="${height}" viewBox="${viewBox}">${content}</svg>` +
      `</svg>`,
  )
}

const outputs = [
  {
    file: "public/admin-icons/icon-192.png",
    size: 192,
    scale: 0.56,
    background: MOSS,
  },
  {
    file: "public/admin-icons/icon-512.png",
    size: 512,
    scale: 0.56,
    background: MOSS,
  },
  // O iPhone arredonda os cantos sozinho e não aceita transparência.
  {
    file: "app/admin/apple-icon.png",
    size: 180,
    scale: 0.62,
    background: MOSS,
  },
  {
    file: "public/admin-icons/badge-96.png",
    size: 96,
    scale: 0.8,
    monochrome: true,
  },
]

for (const { file, size, ...options } of outputs) {
  const target = join(root, file)
  await mkdir(dirname(target), { recursive: true })
  let image = sharp(composeSvg({ size, ...options }))
  if (options.background)
    image = image.flatten({ background: options.background })
  await image.png({ compressionLevel: 9 }).toFile(target)
  console.log(`${file} (${size}x${size})`)
}
