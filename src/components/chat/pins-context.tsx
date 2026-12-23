"use client"
import { createContext, useCallback, useContext, useMemo, useState } from 'react'
import { pinIdByMessage, type PinPage } from '@/lib/group-pins'
import type { PinItem } from '@/api/types.gen'

interface PinsState {
  items: PinItem[]
  canPin: boolean
  pinIdFor: (messageId: string) => string | null
  apply: (page: PinPage) => void
}

const PinsContext = createContext<PinsState>({ items: [], canPin: false, pinIdFor: () => null, apply: () => undefined })

export const usePins = () => useContext(PinsContext)

export function PinsProvider({ initial, canPin, children }: { initial: PinPage | null; canPin: boolean; children: React.ReactNode }) {
  const [items, setItems] = useState<PinItem[]>(initial?.items ?? [])
  const apply = useCallback((page: PinPage) => setItems(page.items), [])
  const value = useMemo<PinsState>(() => {
    const byMessage = pinIdByMessage(items)
    return { items, canPin, pinIdFor: (messageId) => byMessage.get(messageId) ?? null, apply }
  }, [items, canPin, apply])
  return <PinsContext.Provider value={value}>{children}</PinsContext.Provider>
}
