"use client"
import { useCallback, useLayoutEffect, useTransition } from 'react'
import { useRouter } from 'next/navigation'

export function asksAgain(pathname: string, returned: boolean, online: boolean): boolean {
  return returned && online && pathname === '/messages'
}

export function useFreshReturn(): (pathname: string, returned: boolean) => void {
  const { refresh } = useRouter()
  const [asking, ask] = useTransition()
  useLayoutEffect(() => {
    if (!asking) return
    const { style } = document.body
    return () => {
      style.setProperty('overflow-anchor', 'none')
      requestAnimationFrame(() => requestAnimationFrame(() => style.removeProperty('overflow-anchor')))
    }
  }, [asking])
  return useCallback((pathname, returned) => {
    if (asksAgain(pathname, returned, navigator.onLine)) ask(() => refresh())
  }, [refresh])
}
