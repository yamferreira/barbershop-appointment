import type { NextConfig } from "next"

const nextConfig: NextConfig = {
  images: {
    remotePatterns: [
      // Fotos antigas dos serviços.
      {
        hostname: "utfs.io",
      },
      // Fotos enviadas pelo admin. Normalmente saem pelo loader da própria
      // Cloudinary (ServiceImage), mas o host fica liberado para qualquer
      // next/image que receba a URL direto.
      {
        protocol: "https",
        hostname: "res.cloudinary.com",
      },
    ],
  },
  // Link privado do agendamento e o .ics dele: o endereço é uma credencial.
  // Sem Referer para os sites que a página abre, fora de buscador e sem cache.
  async headers() {
    const privateLinkHeaders = [
      { key: "Referrer-Policy", value: "no-referrer" },
      { key: "X-Robots-Tag", value: "noindex, nofollow" },
      { key: "Cache-Control", value: "no-store" },
    ]
    return [
      // Service worker do painel: sem cache, para uma versão nova valer na
      // próxima visita.
      {
        source: "/sw.js",
        headers: [{ key: "Cache-Control", value: "no-cache" }],
      },
      { source: "/agendamento/:path*", headers: privateLinkHeaders },
      { source: "/api/agendamento/:path*", headers: privateLinkHeaders },
    ]
  },
  // Sem `serverActions.bodySizeLimit`: a foto de serviço vai do navegador
  // direto para a Cloudinary, e as server actions recebem só texto.
}

export default nextConfig
