"use client"

import type { CSSProperties } from "react"
import { Toaster as SonnerToaster } from "sonner"

const DESKTOP = { bottom: 24, right: 24 }
const ABOVE_TAB_BAR = { bottom: 'calc(8rem + env(safe-area-inset-bottom))', left: 16, right: 16 }

const DEEP = 'rgb(var(--ep-deep))'
const WHITE = 'rgb(var(--ep-white))'
const RED = 'rgb(var(--ep-red))'
const VARIABLES = { '--success-bg': DEEP, '--success-border': DEEP, '--success-text': WHITE, '--error-text': RED } as CSSProperties

const SUCCESS_ACTION = [
  '[&_[data-button]]:!border [&_[data-button]]:!border-solid [&_[data-button]]:!border-[color:rgb(var(--ep-white))]',
  '[&_[data-button]]:!bg-[color:rgb(var(--ep-deep))] [&_[data-button]]:!text-[color:rgb(var(--ep-white))]',
  '[&_[data-button]:focus-visible]:!shadow-[0_0_0_2px_rgb(var(--ep-white))]',
].join(' ')

const TOAST_FOCUS = 'focus-visible:[box-shadow:0_0_0_2px_rgb(var(--ep-white)),0_0_0_5px_rgb(var(--ep-deep)),0_0_0_7px_rgb(var(--ep-white)),0_4px_12px_rgba(0,0,0,0.1)]'

export function Toaster() {
  return <SonnerToaster richColors position="bottom-right" offset={DESKTOP} mobileOffset={ABOVE_TAB_BAR} style={VARIABLES} toastOptions={{ classNames: { toast: TOAST_FOCUS, success: SUCCESS_ACTION } }} />
}
