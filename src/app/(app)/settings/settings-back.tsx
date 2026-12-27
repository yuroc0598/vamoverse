"use client"
import { usePathname } from 'next/navigation'
import { BackToMe } from '@/components/back-to-me'

const OWN_HEADER = new Set(['/settings', '/settings/account', '/settings/business', '/settings/calendar', '/settings/coaching/courts', '/settings/coaching/gap', '/settings/connections', '/settings/delete', '/settings/family', '/settings/legal', '/settings/notifications', '/settings/notifications/quiet-hours', '/settings/notifications/reminders', '/settings/password', '/settings/payouts', '/settings/privacy', '/settings/privacy/find', '/settings/profile', '/settings/profile/player'])

export function SettingsBack() {
  const pathname = usePathname()
  const path = pathname.replace(/\/$/, '')
  return OWN_HEADER.has(path) || path.startsWith('/settings/profile/') || path.startsWith('/settings/coaching/courts/') || path.startsWith('/settings/calendar/') || path.startsWith('/settings/connections/') ? null : <BackToMe />
}
