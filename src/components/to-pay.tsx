import Link from 'next/link'
import type { ToPay } from '@/server/modules/payments/to-pay'

export function ToPayList({ toPay }: { toPay: ToPay }) {
  return (
    <ul className="divide-y text-sm">
      {toPay.items.map((i) => (
        <li key={i.bookingId ?? i.registrationId}>
          <Link href={i.link} className="flex items-center justify-between gap-3 py-2 hover:underline">
            <span>{i.playerName} · {i.title}<span className="block text-xs text-muted-foreground">{i.whenText} · {i.howText}</span></span>
            <span className="shrink-0 font-medium">{i.amountText}</span>
          </Link>
        </li>
      ))}
    </ul>
  )
}
