"use client"
import { useEffect } from 'react'

export function useResetOnReturn(reset: () => void): void {
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => { if (e.persisted) reset() }
    const onVisible = () => { if (document.visibilityState === 'visible') reset() }
    window.addEventListener('pageshow', onShow)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.removeEventListener('pageshow', onShow)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [reset])
}
