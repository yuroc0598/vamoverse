"use client"
import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { legacyAccountTarget } from '@/lib/profile-fields'

const PASSWORD_PATH = '/settings/password'

export function LegacyAccountAnchor() {
  const router = useRouter()
  useEffect(() => {
    const target = legacyAccountTarget(window.location.hash)
    router.replace(target ?? PASSWORD_PATH)
  }, [router])
  return null
}
