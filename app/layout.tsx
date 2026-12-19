import type { Metadata } from "next"
import localFont from "next/font/local"
import "./globals.css"
import { Toaster } from "./_components/ui/sonner"
import Footer from "./_components/ui/footer"
import AuthProvider from "./_providers/auth"

// Fontes servidas pelo próprio site (app/_fonts, com as licenças): o build
// não depende do Google Fonts. Só o subconjunto latino e os pesos usados.
// `adjustFontFallback` ajusta as medidas da fonte do sistema enquanto a
// fonte carrega (`display: swap`), para o texto não pular de lugar.

// Texto do site inteiro (`font-sans`). Variável: um arquivo só cobre os pesos
// 400, 500, 600 e 700 usados.
const inter = localFont({
  src: "./_fonts/inter/inter-latin-variable.woff2",
  variable: "--font-inter",
  weight: "100 900",
  display: "swap",
  adjustFontFallback: "Arial",
})

// Títulos (`font-display`). Só a 700: o `font-semibold` dos títulos do menu e
// dos diálogos também sai na 700.
const fraunces = localFont({
  src: "./_fonts/fraunces/fraunces-latin-700.woff2",
  variable: "--font-fraunces",
  weight: "700",
  display: "swap",
  adjustFontFallback: "Times New Roman",
})

// Nome "NOBRE" da logo, e só ele.
const cinzel = localFont({
  src: "./_fonts/cinzel/cinzel-latin-600.woff2",
  variable: "--font-cinzel",
  weight: "600",
  display: "swap",
  adjustFontFallback: "Times New Roman",
})

export const metadata: Metadata = {
  title: "Nobre Barbearia",
  description: "Agende seu corte de cabelo e barba online.",
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    // As variáveis das fontes ficam no <html>: é nele que o Tailwind aplica o
    // `font-sans`, e o <body> herda.
    <html
      lang="en"
      className={`dark ${inter.variable} ${fraunces.variable} ${cinzel.variable}`}
    >
      <body className="antialiased">
        <AuthProvider>
          {/* Pelo menos a altura da tela (dvh acompanha a barra do navegador
              no celular), com o rodapé sempre no fim. O miolo é flex para
              que a página, com `flex-1`, estique até o rodapé em vez de deixar
              um vão quando o conteúdo é curto. */}
          <div className="flex min-h-dvh flex-col">
            <div className="flex flex-1 flex-col">{children}</div>
            <Footer />
          </div>
        </AuthProvider>
        <Toaster />
      </body>
    </html>
  )
}
