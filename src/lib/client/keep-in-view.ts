"use client"
import { useEffect, useRef } from 'react'

export function useKeepInView<T extends HTMLElement>(open: boolean, block: ScrollLogicalPosition = 'nearest') {
  const ref = useRef<T>(null)
  useEffect(() => {
    if (open) ref.current?.scrollIntoView({ block, behavior: 'smooth' })
  }, [open, block])
  return ref
}
