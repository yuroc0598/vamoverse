"use client"
import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { legacyHowTarget } from '@/lib/how-i-get-paid-forward'

export function LegacyHowForward() {
  const router = useRouter()
  useEffect(() => {
    const forward = () => {
      const target = legacyHowTarget(window.location.search, window.location.hash)
      if (target) router.replace(target)
    }
    forward()
    window.addEventListener('hashchange', forward)
    return () => window.removeEventListener('hashchange', forward)
  }, [router])
  return null
}
