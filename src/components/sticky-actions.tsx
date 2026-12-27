"use client"
import { createContext, useContext } from 'react'

export const SheetBody = createContext({ inSheet: false, coversBar: false })

export function StickyActions({ children }: { children: React.ReactNode }) {
  const { inSheet, coversBar } = useContext(SheetBody)
  return (
    <div className={!inSheet
      ? 'sticky bottom-[calc(3.75rem+env(safe-area-inset-bottom))] z-10 -mx-4 border-t bg-white/95 px-4 py-3 backdrop-blur md:static md:mx-0 md:border-0 md:bg-transparent md:p-0 md:backdrop-blur-none'
      : coversBar
        ? 'sticky bottom-0 z-10 -mx-4 -mb-5 border-t bg-white/95 px-4 py-3 backdrop-blur md:bottom-0'
        : 'sticky bottom-[var(--tab-bar-height,calc(62px+env(safe-area-inset-bottom)))] z-10 -mx-4 -mb-5 border-t bg-white/95 px-4 py-3 backdrop-blur md:bottom-0'}>
      {children}
    </div>
  )
}
