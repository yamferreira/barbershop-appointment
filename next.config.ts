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
  // Sem `serverActions.bodySizeLimit`: a foto de serviço vai do navegador
  // direto para a Cloudinary, e as server actions recebem só texto.
}

export default nextConfig
