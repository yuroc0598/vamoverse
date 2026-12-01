"use client"

import { Toaster as SonnerToaster } from "sonner"

const BELOW_HEADER = { top: 72, right: 16, left: 16 }

export function Toaster() {
  return <SonnerToaster richColors position="top-right" offset={BELOW_HEADER} mobileOffset={BELOW_HEADER} />
}
