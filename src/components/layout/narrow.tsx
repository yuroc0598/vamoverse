"use client"
import { useEffect, useSyncExternalStore } from 'react'

let narrow = false
const listeners = new Set<() => void>()

export function setNarrowMenu(value: boolean): void {
  if (narrow === value) return
  narrow = value
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function useNarrowMenu(): boolean {
  return useSyncExternalStore(subscribe, () => narrow, () => false)
}

export function NarrowMenuWhileSplit(): null {
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 768px)')
    const sync = () => setNarrowMenu(mq.matches)
    sync()
    mq.addEventListener('change', sync)
    return () => {
      mq.removeEventListener('change', sync)
      setNarrowMenu(false)
    }
  }, [])
  return null
}

export function NarrowMenuWhileOpen(): null {
  useEffect(() => {
    setNarrowMenu(true)
    return () => setNarrowMenu(false)
  }, [])
  return null
}
