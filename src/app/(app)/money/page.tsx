import Link from 'next/link'
import { PageHeader, Section } from '@/components/page'
import { sentClaimText } from '@/components/sent-claim'
import { PaymentRows } from '@/components/payment-rows'
import { FEE_COPY, MONEY_COPY, MONEY_LINE_LABELS, PAY_COPY, PAY_METHOD_LABELS, formatMoney, monthLabel } from '@/lib/format'
import { formatDateTime, todayIn } from '@/lib/time'
import { eventDateRange } from '@/lib/events-format'
import { requireProviderPage } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'
import { MarkPaidButton, NotReceivedButton, RefundSentButton, RemindButton } from './remind-button'
import { MonthControls } from './month-controls'
import { MONTH_PATTERN, monthOf, previousMonthOf } from '@/server/modules/payments/month'

function monthsSince(first: string, current: string): string[] {
  const out: string[] = []
  for (let m = current; m >= first && out.length < 120; m = previousMonthOf(m)) out.push(m)
  return out
}

export default async function MoneyPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const actor = await requireProviderPage()
  const run = runAs(actor)
  const requested = (await searchParams).month
  const selected = requested && MONTH_PATTERN.test(requested) ? requested : null
  const [money, settings, plan, sold] = await Promise.all([run('money.summary', {}), run('provider.settings', {}), run('plan.get', {}), run('credits.sold', {})])
  const tz = settings.timezone
  const current = monthOf(todayIn(tz))
  const report = await run('money.month', { month: selected ?? current })
  const months = monthsSince(report.firstMonth, current)
  const net = money.collectedCents - money.refundedCents - money.feesCents
  const feeLabel = plan.current === 'pro' ? 'Platform fees (Pro: none)' : `Platform fees (${plan.plans.free.feeBps / 100}%)`
  const tiles: [string, number][] = selected
    ? [[MONEY_LINE_LABELS.collected, report.collectedCents], [MONEY_LINE_LABELS.refunded, report.refundedCents], [feeLabel, report.platformFeesCents], [MONEY_LINE_LABELS.net, report.netCents]]
    : [[MONEY_LINE_LABELS.collected, money.collectedCents], [MONEY_LINE_LABELS.refunded, money.refundedCents], [feeLabel, money.feesCents], [MONEY_LINE_LABELS.net, net]]
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageHeader title="Money" description={`${selected ? monthLabel(selected) : MONEY_LINE_LABELS.last30Days}. ${MONEY_COPY.cardProcessing}`} />
      <MonthControls months={months} selected={selected} />
      {!settings.chargesEnabled && (
        <Link href="/settings/payouts" className="block rounded-xl bg-amber-50 p-4 text-sm hover:bg-amber-100">Connect payouts to take card payments →</Link>
      )}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {tiles.map(([label, cents]) => (
          <div key={label} className="rounded-2xl border bg-white p-4">
            <div className="text-xs text-muted-foreground">{label}</div>
            <div className="text-xl font-bold">{formatMoney(cents as number)}</div>
          </div>
        ))}
      </div>
      {!selected && money.refundedDirectCents > 0 && <p className="text-sm text-muted-foreground">{MONEY_LINE_LABELS.refundedDirect}: {formatMoney(money.refundedDirectCents)}</p>}
      {selected && (
        <Section title={monthLabel(selected)} description={`${report.sessionsCount} ${MONEY_LINE_LABELS.sessions.toLowerCase()}${report.disputedCents ? ` · ${MONEY_LINE_LABELS.disputed} ${formatMoney(report.disputedCents)}` : ''}${report.paidOutsideCents ? ` · ${MONEY_LINE_LABELS.paidOutside} ${formatMoney(report.paidOutsideCents)}` : ''}${report.processingFeesCents ? ` · ${FEE_COPY.paidByPlayers} ${formatMoney(report.processingFeesCents)}` : ''}`}>
          {report.rows.length === 0 ? <p className="text-sm text-muted-foreground">No money moved this month.</p> : (
            <ul className="divide-y text-sm">
              {report.rows.map((r, i) => (
                <li key={`${r.type}-${r.paymentId ?? i}-${i}`} className="flex justify-between gap-3 py-2">
                  <span>{formatDateTime(r.at, tz, { weekday: undefined })} · {r.payerName} · {r.description}{r.type === 'payment' ? '' : ` · ${r.type === 'refund' ? 'refund' : r.type === 'dispute' ? 'disputed' : 'paid outside the app'}`}</span>
                  <span className={`font-medium ${r.type === 'dispute' || r.type === 'paid_outside' ? 'text-muted-foreground' : ''}`}>{formatMoney(r.amountCents)}</span>
                </li>
              ))}
            </ul>
          )}
        </Section>
      )}
      {money.toRefund.length > 0 && (
        <Section title={PAY_COPY.toRefundTitle} description={PAY_COPY.toRefundHelp}>
          <ul className="divide-y text-sm">
            {money.toRefund.map((r) => (
              <li key={r.bookingId ?? r.registrationId} className="flex items-center justify-between gap-3 py-2">
                <span>
                  {r.playerName} · {r.title}
                  <span className="block text-xs text-muted-foreground">{r.reasons.join(' · ')}</span>
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  <span className="font-medium">{formatMoney(r.amountCents)} · {PAY_METHOD_LABELS[r.method]}</span>
                  <RefundSentButton confirm={r.confirm} target={r.bookingId ? { bookingId: r.bookingId } : { registrationId: r.registrationId! }} />
                </span>
              </li>
            ))}
          </ul>
        </Section>
      )}
      <Section title={`Owed to you (${formatMoney(money.owedCents)})`} description="Mark cash, Venmo and Zelle payments as paid from the session or sign-up list. We remind people automatically the day after, then after 3 and 7 days.">
        {money.owed.length + money.owedEvents.length === 0 ? <p className="text-sm text-muted-foreground">Everyone’s paid up.</p> : (
          <ul className="divide-y text-sm">
            {money.owed.map((o) => (
              <li key={o.bookingId} className="flex items-center justify-between gap-3 py-2">
                <span>
                  <Link href={`/sessions/${o.sessionId}`} className="hover:underline">{o.playerName} · {o.sessionTitle}</Link> · {formatDateTime(o.startsAt, tz)}{o.paymentStatus === 'failed' ? ' · card failed' : o.payMethod && o.payMethod !== 'card' ? ` · ${PAY_METHOD_LABELS[o.payMethod as 'cash']}` : ''}
                  {o.lastRemindedAt && <span className="text-muted-foreground"> · reminded {formatDateTime(o.lastRemindedAt, tz)}</span>}
                  {o.sentClaim && <span className="block text-xs font-medium text-blue-700">{sentClaimText(o.sentClaim, tz)}</span>}
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  {(o.amountCents > 0 || !o.sentClaim) && <span className="font-medium">{formatMoney(o.amountCents)}</span>}
                  {o.sentClaim && o.actions.markPaid && <MarkPaidButton target={{ bookingId: o.bookingId }} />}
                  {o.actions.notReceived && <NotReceivedButton target={{ bookingId: o.bookingId }} playerName={o.playerName} />}
                  {!o.sentClaim && <RemindButton target={{ bookingId: o.bookingId }} canRemind={o.canRemind} />}
                </span>
              </li>
            ))}
            {money.owedEvents.map((o) => (
              <li key={o.registrationId} className="flex items-center justify-between gap-3 py-2">
                <span>
                  <Link href={`/events/${o.eventId}?tab=signups`} className="hover:underline">{o.playerName} · {o.eventTitle}</Link> · {eventDateRange(o.firstDay, o.firstDay)}
                  {o.lastRemindedAt && <span className="text-muted-foreground"> · reminded {formatDateTime(o.lastRemindedAt, tz)}</span>}
                  {o.sentClaim && <span className="block text-xs font-medium text-blue-700">{sentClaimText(o.sentClaim, tz)}</span>}
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  {(o.amountCents > 0 || !o.sentClaim) && <span className="font-medium">{formatMoney(o.amountCents)}</span>}
                  {o.sentClaim && o.actions.markPaid && <MarkPaidButton target={{ registrationId: o.registrationId }} />}
                  {o.actions.notReceived && <NotReceivedButton target={{ registrationId: o.registrationId }} playerName={o.playerName} />}
                  {!o.sentClaim && <RemindButton target={{ registrationId: o.registrationId }} canRemind={o.canRemind} />}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>
      <Section title="Recent payments">
        <PaymentRows payments={money.recent} who={(p) => p.payerName} timeZone={tz} side="coach" />
      </Section>
      {sold.length > 0 && (
        <Section title="Packages sold">
          <ul className="divide-y text-sm">
            {sold.map((p) => <li key={p.id} className="py-2">{p.name} · {p.creditsTotal - p.creditsUsed} of {p.creditsTotal} credits left</li>)}
          </ul>
        </Section>
      )}
    </div>
  )
}
