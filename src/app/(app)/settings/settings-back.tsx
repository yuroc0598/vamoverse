"use client"
import { usePathname } from 'next/navigation'
import { BackToMe } from '@/components/back-to-me'

const OWN_HEADER = new Set(['/settings', '/settings/account', '/settings/password', '/settings/business', '/settings/delete', '/settings/legal', '/settings/notifications', '/settings/privacy', '/settings/profile', '/settings/profile/player', '/settings/family', '/settings/payouts', '/settings/calendar'])

export function SettingsBack() {
  const pathname = usePathname()
  const path = pathname.replace(/\/$/, '')
  return OWN_HEADER.has(path) || path.startsWith('/settings/profile/') ? null : <BackToMe />
}
