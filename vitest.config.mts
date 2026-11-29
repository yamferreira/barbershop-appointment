import { fileURLToPath } from "node:url"
import { defineConfig } from "vitest/config"

// Só as funções puras (app/**/*.test.ts). O fuso de quem executa vem do
// script `npm test`, que roda tudo duas vezes: TZ=America/Sao_Paulo e TZ=UTC.
export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./", import.meta.url)) },
  },
  test: {
    environment: "node",
    include: ["app/**/*.test.ts"],
  },
})
