"use client"

import type { CSSProperties } from "react"
import { Toaster as SonnerToaster } from "sonner"

const DESKTOP = { bottom: 24 }
const ABOVE_TAB_BAR = { bottom: 'calc(8rem + env(safe-area-inset-bottom))' }

const GREEN = 'rgb(var(--ep-green))'
const WHITE = 'rgb(var(--ep-white))'
const RED = 'rgb(var(--ep-red))'
const LINE = 'rgb(var(--ep-line))'
const VARIABLES = { '--success-bg': GREEN, '--success-border': GREEN, '--success-text': WHITE, '--error-bg': WHITE, '--error-border': LINE, '--error-text': RED } as CSSProperties

const NOTICE = [
  '!block !w-fit !max-w-[330px] !mx-auto !relative !justify-center !rounded-[14px] !border-0 !px-4 !py-2.5 !text-center !text-sm !font-semibold !shadow-none md:!left-[83px]',
  '[&_[data-icon]]:!hidden',
  '[&:not([data-type="error"])]:!bg-[color:rgb(var(--ep-green))] [&:not([data-type="error"])]:!text-white',
  '[&[data-type="error"]]:!border [&[data-type="error"]]:!border-solid [&[data-type="error"]]:!border-[color:rgb(var(--ep-line))] [&[data-type="error"]]:!bg-white [&[data-type="error"]]:!text-[color:rgb(var(--ep-red))]',
  '[&_[data-button]]:!border [&_[data-button]]:!border-solid [&_[data-button]]:!border-[color:rgb(var(--ep-white))]',
  '[&_[data-button]]:!bg-transparent [&_[data-button]]:!text-[color:rgb(var(--ep-white))]',
  '[&_[data-button]:focus-visible]:!shadow-[0_0_0_2px_rgb(var(--ep-white))]',
].join(' ')

const TOAST_FOCUS = 'focus-visible:[box-shadow:0_0_0_2px_rgb(var(--ep-white)),0_0_0_5px_rgb(var(--ep-ink)),0_0_0_7px_rgb(var(--ep-white)),0_4px_12px_rgba(0,0,0,0.1)]'

export function Toaster() {
  return <SonnerToaster richColors position="bottom-center" visibleToasts={1} offset={DESKTOP} mobileOffset={ABOVE_TAB_BAR} style={VARIABLES}
    className="[font-family:inherit]"
    toastOptions={{ classNames: { toast: `${NOTICE} ${TOAST_FOCUS}` } }} />
}
