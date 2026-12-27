import Link from 'next/link'
import { Section } from '@/components/page'
import { FEE_COPY, MONEY_COPY, MONEY_LINE_LABELS, formatMoney, monthLabel, monthRowsText } from '@/lib/format'
import { formatDateTime, todayIn } from '@/lib/time'
import { ask } from '@/web/ask'
import { getCoachSettings, getMoneyMonth, getMoneySummary, listSoldCredits } from '@/api/sdk.gen'
import { MonthControls } from './month-controls'
import { MONEY_NOTICE } from '@/lib/calendar-format'
import { MONTH_PATTERN, monthOf, previousMonthOf } from '@/web/money'

function Who({ text, row }: { text: string; row: { playerId?: string | null; student?: boolean } }) {
  return row.student && row.playerId ? <Link href={`/people/${row.playerId}?from=%2Fmoney`} className="hover:underline">{text}</Link> : <>{text}</>
}

function MoneyRowList({ rows, timeZone, empty }: { rows: { at: Date; type: string; paymentId: string | null; whoText: string; playerId?: string | null; student?: boolean; description: string; detail: string | null; amountCents: number }[]; timeZone: string; empty: string }) {
  if (!rows.length) return <p className="text-sm text-muted-foreground">{empty}</p>
  return (
    <ul className="divide-y text-sm">
      {[...rows].reverse().map((r, i) => (
        <li key={`${r.type}-${r.paymentId ?? i}-${i}`} className="flex justify-between gap-3 py-2">
          <span>{formatDateTime(r.at, timeZone, { weekday: undefined })} · <Who text={r.whoText} row={r} /> · {r.description}{r.detail ? ` · ${r.detail}` : ''}</span>
          <span className={`shrink-0 font-medium ${r.type === 'dispute' ? 'text-muted-foreground' : ''}`}>{formatMoney(r.amountCents)}</span>
        </li>
      ))}
    </ul>
  )
}

function monthsSince(first: string, current: string): string[] {
  const out: string[] = []
  for (let m = current; m >= first && out.length < 120; m = previousMonthOf(m)) out.push(m)
  return out
}

export async function YouGetPaid({ month, title }: { month: string | undefined; title: string | null }) {
  const selected = month && MONTH_PATTERN.test(month) ? month : null
  const [money, settings, sold] = await Promise.all([ask(getMoneySummary), ask(getCoachSettings), ask(listSoldCredits)])
  const tz = settings.timezone
  const current = monthOf(todayIn(tz))
  const report = await ask(getMoneyMonth, { path: { month: selected ?? current } })
  const months = monthsSince(report.firstMonth, current)
  const net = money.collectedCents - money.refundedCents - money.feesCents
  const feeLabel = money.feeLabel
  const tiles: [string, number][] = selected
    ? [[MONEY_LINE_LABELS.collected, report.collectedCents], [MONEY_LINE_LABELS.refunded, report.refundedCents], [feeLabel, report.platformFeesCents], [MONEY_LINE_LABELS.net, report.netCents]]
    : [[MONEY_LINE_LABELS.collected, money.collectedCents], [MONEY_LINE_LABELS.refunded, money.refundedCents], [feeLabel, money.feesCents], [MONEY_LINE_LABELS.net, net]]
  return (
    <div id="get-paid" className="scroll-mt-20 space-y-6">
      <div>
        {title && <h2 className="text-xl font-bold">{title}</h2>}
        <p className="text-sm text-muted-foreground">{`${selected ? monthLabel(selected) : MONEY_LINE_LABELS.last30Days}. ${MONEY_COPY.cardProcessing}`}</p>
      </div>
      <MonthControls months={months} selected={selected} />
      {!settings.chargesEnabled && (
        <Link href="/money/how-i-get-paid#card" className="block rounded-xl bg-amber-50 p-4 text-sm hover:bg-amber-100">{MONEY_NOTICE} →</Link>
      )}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {tiles.map(([label, cents]) => (
          <div key={label} className="rounded-2xl border bg-white p-4">
            <div className="text-xs text-muted-foreground">{label}</div>
            <div className="text-xl font-bold">{formatMoney(cents)}</div>
          </div>
        ))}
      </div>
      {selected ? (
        <Section title={monthLabel(selected)} description={`${report.monthText} · ${monthRowsText(report.rows.length)}${report.disputedCents ? ` · ${MONEY_LINE_LABELS.disputed} ${formatMoney(report.disputedCents)}` : ''}${report.processingFeesCents ? ` · ${FEE_COPY.paidByPlayers} ${formatMoney(report.processingFeesCents)}` : ''}`}>
          <MoneyRowList rows={report.rows} timeZone={tz} empty="No money moved this month." />
        </Section>
      ) : (
        <Section title={MONEY_LINE_LABELS.last30Days} description={`${money.paidOutsideCents ? `${MONEY_LINE_LABELS.paidOutside} ${formatMoney(money.paidOutsideCents)} · ` : ''}${monthRowsText(money.rows.length)}`}>
          <MoneyRowList rows={money.rows} timeZone={tz} empty="No money moved in the last 30 days." />
        </Section>
      )}
      {sold.items.length > 0 && (
        <Section title="Packages sold">
          <ul className="divide-y text-sm">
            {sold.items.map((p) => <li key={p.id} className="py-2">{p.name} · {p.creditsTotal - p.creditsUsed} of {p.creditsTotal} credits left</li>)}
          </ul>
        </Section>
      )}
    </div>
  )
}
