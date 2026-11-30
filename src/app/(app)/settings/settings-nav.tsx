"use client"
import { usePathname } from 'next/navigation'
import { SubNav } from '@/components/page'

const ITEMS = [
  { href: '/settings/account', label: 'Profile' },
  { href: '/settings/family', label: 'Family' },
  { href: '/settings/business', label: 'Coaching & hitting' },
  { href: '/settings/payouts', label: 'Card payments & plan' },
  { href: '/settings/getting-paid', label: 'Getting paid' },
  { href: '/settings/payments', label: 'Payments' },
  { href: '/settings/calendar', label: 'Calendar' },
  { href: '/events', label: 'Camps & tournaments' },
]

export function SettingsNav({ isProvider }: { isProvider: boolean }) {
  const pathname = usePathname()
  const items = isProvider ? ITEMS : ITEMS.filter((i) => i.href !== '/settings/payouts' && i.href !== '/settings/getting-paid')
  return <SubNav items={items} active={pathname} />
}
