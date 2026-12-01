"use client"

import { Toaster as SonnerToaster } from "sonner"

const DESKTOP = { bottom: 24, right: 24 }
const ABOVE_TAB_BAR = { bottom: 'calc(4.5rem + env(safe-area-inset-bottom))', left: 16, right: 16 }

export function Toaster() {
  return <SonnerToaster richColors position="bottom-right" offset={DESKTOP} mobileOffset={ABOVE_TAB_BAR} />
}
