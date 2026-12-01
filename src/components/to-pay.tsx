import Link from 'next/link'
import { formatMoney, nameList } from '@/lib/format'
import type { ToPay } from '@/server/modules/payments/to-pay'

type Item = ToPay['items'][number]

function byOrder(items: Item[]): Item[][] {
  const groups = new Map<string, Item[]>()
  for (const i of items) {
    const key = i.orderId ?? i.bookingId ?? i.registrationId ?? i.link
    groups.set(key, [...(groups.get(key) ?? []), i])
  }
  return [...groups.values()]
}

export function ToPayList({ toPay }: { toPay: ToPay }) {
  return (
    <ul className="divide-y text-sm">
      {byOrder(toPay.items).map((group) => {
        const first = group[0]
        const titles = [...new Set(group.map((i) => i.title))].join(', ')
        const names = nameList([...new Set(group.map((i) => i.playerName))])
        const total = group.length > 1 ? formatMoney(group.reduce((n, i) => n + i.amountCents, 0)) : first.amountText
        return (
          <li key={first.orderId ?? first.bookingId ?? first.registrationId}>
            <Link href={first.link} className="flex items-center justify-between gap-3 py-2 hover:underline">
              <span>{names} · {titles}<span className="block text-xs text-muted-foreground">{first.dueText ?? first.whenText} · {first.howText}</span></span>
              <span className="shrink-0 font-medium">{total}</span>
            </Link>
          </li>
        )
      })}
    </ul>
  )
}
