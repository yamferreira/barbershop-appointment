"use client"

import { useEffect, useState } from "react"
import { detectInAppBrowser, type InAppBrowser } from "../_lib/in-app-browser"

/**
 * O navegador embutido em que a página está (Instagram, Facebook, TikTok...),
 * ou `null`. Lido depois de montar: no servidor e no primeiro render é sempre
 * `null`, então o HTML bate e os navegadores comuns não mudam em nada.
 */
export const useInAppBrowser = (): InAppBrowser | null => {
  const [inAppBrowser, setInAppBrowser] = useState<InAppBrowser | null>(null)
  useEffect(() => {
    setInAppBrowser(detectInAppBrowser(navigator.userAgent))
  }, [])
  return inAppBrowser
}
