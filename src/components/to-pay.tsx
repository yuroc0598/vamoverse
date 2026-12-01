import Link from 'next/link'
import { MONEY_PAGE_COPY, TODO_LIST_COPY, TO_PAY_COPY } from '@/lib/format'
import type { ToPay } from '@/server/modules/payments/to-pay'

type Item = ToPay['items'][number]

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const WAITING = new RegExp(`^${escape(TO_PAY_COPY.waitingConfirm).replace(escape('{coach}'), '(.+?)').replace(escape('{amount}'), '.+')}$`)

const key = (i: Item) => i.orderId ?? i.bookingId ?? i.registrationId ?? i.link

function billLine(i: Item): string {
  const fee = i.feeKind === 'no_show' ? capital(TODO_LIST_COPY.noShowFee) : i.feeKind === 'late_cancel' ? capital(TODO_LIST_COPY.lateFee) : null
  return [fee, i.cardFailed ? TODO_LIST_COPY.cardFailed : null, i.dueText ?? i.whenText, i.howText].filter(Boolean).join(' · ')
}

export function ToPayList({ toPay }: { toPay: ToPay }) {
  const bills = toPay.items.filter((i) => !i.waiting)
  const waiting = toPay.items.filter((i) => i.waiting)
  const coaches = [...new Set(waiting.map((i) => WAITING.exec(i.dueText ?? '')?.[1] ?? null))]
  const waitingTitle = coaches.length === 1 && coaches[0] ? MONEY_PAGE_COPY.waitingFor.replace('{coach}', coaches[0]) : MONEY_PAGE_COPY.waitingSeveral
  return (
    <div className="space-y-4">
      {bills.length > 0 && (
        <ul className="divide-y text-sm">
          {bills.map((i) => (
            <li key={key(i)}>
              <Link href={i.link} className="flex items-start justify-between gap-3 py-2 hover:underline">
                <span className="min-w-0">{i.playerName} · {i.title}<span className="block text-xs text-muted-foreground">{billLine(i)}</span></span>
                <span className="shrink-0 font-medium">{i.amountText}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {waiting.length > 0 && (
        <div>
          <h3 className="text-xs font-semibold text-muted-foreground">{waitingTitle}</h3>
          <ul className="divide-y text-sm">
            {waiting.map((i) => (
              <li key={key(i)}>
                <Link href={i.link} className="block py-2 hover:underline">
                  {i.playerName} · {i.title}<span className="block text-xs font-medium text-blue-700">{i.dueText ?? i.whenText}</span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
