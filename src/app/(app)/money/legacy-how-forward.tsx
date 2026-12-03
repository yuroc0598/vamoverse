"use client"
import { useEffect } from 'react'
import { useRouter } from 'next/navigation'

const LEGACY = new Set(['#how', '#card', '#venmo', '#zelle', '#cash'])
const TARGET = '/money/how-i-get-paid'

export function LegacyHowForward() {
  const router = useRouter()
  useEffect(() => {
    const forward = () => {
      const hash = window.location.hash
      if (!LEGACY.has(hash)) return
      const returned = new URLSearchParams(window.location.search).get('returned')
      router.replace(`${TARGET}${returned ? `?returned=${encodeURIComponent(returned)}` : ''}${hash}`)
    }
    forward()
    window.addEventListener('hashchange', forward)
    return () => window.removeEventListener('hashchange', forward)
  }, [router])
  return null
}
