"use client"
import { usePathname } from 'next/navigation'
import { SubNav } from '@/components/page'

const ITEMS = [
  { href: '/settings/account', label: 'Profile' },
  { href: '/settings/family', label: 'Family' },
  { href: '/settings/business', label: 'Coaching & paid hitting' },
  { href: '/settings/payouts', label: 'Packages' },
  { href: '/money', label: 'Money' },
  { href: '/settings/calendar', label: 'Calendar' },
  { href: '/events', label: 'Camps & tournaments' },
]

export function SettingsNav({ isProvider, hasKids }: { isProvider: boolean; hasKids: boolean }) {
  const pathname = usePathname()
  const items = (isProvider ? ITEMS : ITEMS.filter((i) => i.href !== '/settings/payouts' && i.href !== '/settings/business')).filter((i) => hasKids || i.href !== '/settings/family')
  return <SubNav items={items} active={pathname} />
}
