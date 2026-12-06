"use client"
import { usePathname } from 'next/navigation'
import { BackToMe } from '@/components/back-to-me'

const OWN_HEADER = new Set(['/settings', '/settings/business', '/settings/legal', '/settings/profile', '/settings/family', '/settings/payouts'])

export function SettingsBack() {
  const pathname = usePathname()
  const path = pathname.replace(/\/$/, '')
  return OWN_HEADER.has(path) ? null : <BackToMe />
}
