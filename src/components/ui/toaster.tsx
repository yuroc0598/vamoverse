"use client"

import type { CSSProperties } from "react"
import { Toaster as SonnerToaster } from "sonner"

const DESKTOP = { bottom: 24, right: 24 }
const ABOVE_TAB_BAR = { bottom: 'calc(8rem + env(safe-area-inset-bottom))', left: 16, right: 16 }

const DEEP = 'rgb(var(--ep-deep))'
const WHITE = 'rgb(var(--ep-white))'
const SUCCESS = { '--success-bg': DEEP, '--success-border': DEEP, '--success-text': WHITE } as CSSProperties

const SUCCESS_ACTION = [
  '[&_[data-button]]:!border [&_[data-button]]:!border-solid [&_[data-button]]:!border-[color:rgb(var(--ep-white))]',
  '[&_[data-button]]:!bg-[color:rgb(var(--ep-deep))] [&_[data-button]]:!text-[color:rgb(var(--ep-white))]',
  '[&_[data-button]:focus-visible]:!shadow-[0_0_0_2px_rgb(var(--ep-white))]',
].join(' ')

export function Toaster() {
  return <SonnerToaster richColors position="bottom-right" offset={DESKTOP} mobileOffset={ABOVE_TAB_BAR} style={SUCCESS} toastOptions={{ classNames: { success: SUCCESS_ACTION } }} />
}
