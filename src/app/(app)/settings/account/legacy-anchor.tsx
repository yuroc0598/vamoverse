"use client"
import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { legacyAccountTarget } from '@/lib/profile-fields'

export function LegacyAccountAnchor() {
  const router = useRouter()
  useEffect(() => {
    const target = legacyAccountTarget(window.location.hash)
    if (target) router.replace(target)
  }, [router])
  return null
}
