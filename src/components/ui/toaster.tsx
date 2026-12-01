"use client"

import { Toaster as SonnerToaster } from "sonner"

const BELOW_HEADER = { top: 'calc(72px + env(safe-area-inset-top))', right: 16, left: 16 }

export function Toaster() {
  return <SonnerToaster richColors position="top-right" offset={BELOW_HEADER} mobileOffset={BELOW_HEADER} />
}
