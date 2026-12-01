import Link from 'next/link'
import type { ToPay } from '@/server/modules/payments/to-pay'

export function ToPayList({ toPay }: { toPay: ToPay }) {
  return (
    <ul className="divide-y text-sm">
      {toPay.items.map((i) => (
        <li key={i.orderId ?? i.bookingId ?? i.registrationId ?? i.link}>
          <Link href={i.link} className="flex items-start justify-between gap-3 py-2 hover:underline">
            <span className="min-w-0">{i.playerName} · {i.title}<span className={`block text-xs ${i.waiting ? 'font-medium text-blue-700' : 'text-muted-foreground'}`}>{i.waiting ? i.dueText ?? i.whenText : `${i.dueText ?? i.whenText} · ${i.howText}`}</span></span>
            <span className={`shrink-0 font-medium ${i.waiting ? 'text-muted-foreground' : ''}`}>{i.amountText}</span>
          </Link>
        </li>
      ))}
    </ul>
  )
}
