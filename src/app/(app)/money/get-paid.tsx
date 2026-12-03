import Link from 'next/link'
import { Section } from '@/components/page'
import { sentClaimText } from '@/components/sent-claim'
import { FEE_COPY, MONEY_COPY, MONEY_LINE_LABELS, PAY_COPY, PAY_METHOD_LABELS, ROSTER_PAYMENT_LABELS, TODO_LIST_COPY, formatMoney, monthLabel } from '@/lib/format'
import { formatDateTime, todayIn } from '@/lib/time'
import { eventDateRange } from '@/lib/events-format'
import type { ProviderActor } from '@/server/commands/define'
import { runAs } from '@/server/commands/run'
import { ClaimAnswerButtons, FixPaidButton, MarkPaidButton, NotReceivedButton, RefundSentButton, RemindButton } from './remind-button'
import type { PaidFix } from '@/server/modules/payments/paid-fix'
import { MonthControls } from './month-controls'
import { MONEY_NOTICE } from '@/lib/calendar-format'
import { MONTH_PATTERN, monthOf, previousMonthOf } from '@/server/modules/payments/month'

function Who({ text, row }: { text: string; row: { playerId?: string | null; student?: boolean } }) {
  return row.student && row.playerId ? <Link href={`/people/${row.playerId}?from=%2Fmoney`} className="hover:underline">{text}</Link> : <>{text}</>
}

function MoneyRowList({ rows, timeZone, empty }: { rows: { at: Date; type: string; paymentId: string | null; whoText: string; playerId?: string | null; student?: boolean; description: string; detail: string | null; amountCents: number; fix: PaidFix | null }[]; timeZone: string; empty: string }) {
  if (!rows.length) return <p className="text-sm text-muted-foreground">{empty}</p>
  return (
    <ul className="divide-y text-sm">
      {[...rows].reverse().map((r, i) => (
        <li key={`${r.type}-${r.paymentId ?? i}-${i}`} className="flex justify-between gap-3 py-2">
          <span>{formatDateTime(r.at, timeZone, { weekday: undefined })} · <Who text={r.whoText} row={r} /> · {r.description}{r.detail ? ` · ${r.detail}` : ''}{r.fix && <span className="ml-2"><FixPaidButton fix={r.fix} /></span>}</span>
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

export async function YouGetPaid({ actor, month, title }: { actor: ProviderActor; month: string | undefined; title: string | null }) {
  const run = runAs(actor)
  const selected = month && MONTH_PATTERN.test(month) ? month : null
  const [money, settings, sold] = await Promise.all([run('money.summary', {}), run('provider.settings', {}), run('credits.sold', {})])
  const tz = settings.timezone
  const current = monthOf(todayIn(tz))
  const report = await run('money.month', { month: selected ?? current })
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
      {money.notPaidTodo && <a href="#not-paid" className="block rounded-xl bg-amber-50 p-4 text-sm font-medium hover:bg-amber-100">{money.notPaidTodo} →</a>}
      {!settings.chargesEnabled && (
        <Link href="/money/how-i-get-paid#card" className="block rounded-xl bg-amber-50 p-4 text-sm hover:bg-amber-100">{MONEY_NOTICE} →</Link>
      )}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {tiles.map(([label, cents]) => (
          <div key={label} className="rounded-2xl border bg-white p-4">
            <div className="text-xs text-muted-foreground">{label}</div>
            <div className="text-xl font-bold">{formatMoney(cents as number)}</div>
          </div>
        ))}
      </div>
      {selected && (
        <Section title={monthLabel(selected)} description={`${report.monthText}${report.disputedCents ? ` · ${MONEY_LINE_LABELS.disputed} ${formatMoney(report.disputedCents)}` : ''}${report.processingFeesCents ? ` · ${FEE_COPY.paidByPlayers} ${formatMoney(report.processingFeesCents)}` : ''}`}>
          <MoneyRowList rows={report.rows} timeZone={tz} empty="No money moved this month." />
        </Section>
      )}
      {money.claimChecks && (
        <Section id="claim-checks" className="scroll-mt-20" title={money.claimChecks.title}>
          <ul className="divide-y text-sm">
            {money.claimChecks.rows.map((c) => (
              <li key={c.id} className="flex flex-col gap-2 py-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
                <span>{c.text}</span>
                <ClaimAnswerButtons checkId={c.id} yesLabel={c.yesLabel} noLabel={c.noLabel} />
              </li>
            ))}
          </ul>
        </Section>
      )}
      {money.claims && (
        <Section id="claims" className="scroll-mt-20" title={money.claims.title}>
          <ul className="divide-y text-sm">
            {money.claims.rows.map((c) => (
              <li key={c.bookingId ?? c.registrationId} className="flex flex-col gap-2 py-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
                <span>
                  <Who text={c.whoText} row={c} /> · <Link href={c.sessionId ? `/sessions/${c.sessionId}` : `/events/${c.eventId}?tab=signups`} className="hover:underline">{c.title}</Link> · {c.whenText}
                  <span className="block text-xs font-medium text-blue-700">{c.text}</span>
                </span>
                <span className="flex flex-wrap items-center gap-2 sm:shrink-0">
                  <MarkPaidButton target={c.orderId ? { orderId: c.orderId } : c.bookingId ? { bookingId: c.bookingId } : { registrationId: c.registrationId! }} confirm={c.markPaidConfirm} methods={c.markPaidMethods} preferred={c.markPaidMethod} label={TODO_LIST_COPY.gotIt} />
                  <NotReceivedButton target={c.orderId ? { orderId: c.orderId } : c.bookingId ? { bookingId: c.bookingId } : { registrationId: c.registrationId! }} playerName={c.playerName} label={TODO_LIST_COPY.notYet} />
                </span>
              </li>
            ))}
          </ul>
        </Section>
      )}
      {money.toRefund.length > 0 && (
        <Section title={PAY_COPY.toRefundTitle} description={PAY_COPY.toRefundHelp}>
          <ul className="divide-y text-sm">
            {money.toRefund.map((r) => (
              <li key={r.bookingId ?? r.registrationId} className="flex flex-col gap-2 py-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
                <span>
                  <Who text={r.playerName} row={r} /> · {r.title}
                  <span className="block text-xs text-muted-foreground">{r.reasonText}</span>
                </span>
                <span className="flex flex-wrap items-center gap-2 sm:shrink-0">
                  <span className="font-medium">{formatMoney(r.amountCents)} · {PAY_METHOD_LABELS[r.method]}</span>
                  <RefundSentButton confirm={r.confirm} target={r.bookingId ? { bookingId: r.bookingId } : { registrationId: r.registrationId! }} />
                </span>
              </li>
            ))}
          </ul>
        </Section>
      )}
      <Section id="not-paid" className="scroll-mt-20" title={money.notPaidTitle} description={MONEY_COPY.notPaidHelp}>
        {money.owed.length + money.owedEvents.length === 0 ? <p className="text-sm text-muted-foreground">{MONEY_COPY.allPaid}</p> : (
          <ul className="divide-y text-sm">
            {money.owed.map((o) => (
              <li key={o.bookingId} className="flex flex-col gap-2 py-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
                <span>
                  <Who text={o.whoText} row={o} /> · <Link href={`/sessions/${o.sessionId}`} className="hover:underline">{o.sessionTitle}</Link> · {formatDateTime(o.startsAt, tz)}{o.paymentStatus === 'failed' ? ` · ${ROSTER_PAYMENT_LABELS.failed}` : o.payMethod && o.payMethod !== 'card' ? ` · ${PAY_METHOD_LABELS[o.payMethod as 'cash']}` : ''}
                  {o.canRemind && o.remindedText && <span className="text-muted-foreground"> · {o.remindedText}</span>}
                  {o.sentClaim && <span className="block text-xs font-medium text-blue-700">{sentClaimText(o.sentClaim, tz)}</span>}
                </span>
                <span className="flex flex-wrap items-center gap-2 sm:shrink-0">
                  {(o.amountCents > 0 || !o.sentClaim) && <span className="font-medium">{formatMoney(o.amountCents)}</span>}
                  {o.actions.markPaid && <MarkPaidButton target={{ bookingId: o.bookingId }} confirm={o.markPaidConfirm} methods={o.markPaidMethods} preferred={o.markPaidMethod} label={o.markPaidLabel} />}
                  {o.actions.notReceived && <NotReceivedButton target={{ bookingId: o.bookingId }} playerName={o.playerName} label={o.notReceivedLabel} />}
                  {!o.sentClaim && <RemindButton target={{ bookingId: o.bookingId }} canRemind={o.canRemind} remindedText={o.remindedText} />}
                </span>
              </li>
            ))}
            {money.owedEvents.map((o) => (
              <li key={o.registrationId} className="flex flex-col gap-2 py-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
                <span>
                  <Who text={o.whoText} row={o} /> · <Link href={`/events/${o.eventId}?tab=signups`} className="hover:underline">{o.eventTitle}</Link> · {eventDateRange(o.firstDay, o.firstDay)}{o.methodText ? ` · ${o.methodText}` : ''}
                  {o.canRemind && o.remindedText && <span className="text-muted-foreground"> · {o.remindedText}</span>}
                  {o.sentClaim && <span className="block text-xs font-medium text-blue-700">{sentClaimText(o.sentClaim, tz)}</span>}
                </span>
                <span className="flex flex-wrap items-center gap-2 sm:shrink-0">
                  {(o.amountCents > 0 || !o.sentClaim) && <span className="font-medium">{formatMoney(o.amountCents)}</span>}
                  {o.actions.markPaid && <MarkPaidButton target={{ registrationId: o.registrationId }} confirm={o.markPaidConfirm} methods={o.markPaidMethods} preferred={o.markPaidMethod} label={o.markPaidLabel} />}
                  {o.actions.notReceived && <NotReceivedButton target={{ registrationId: o.registrationId }} playerName={o.playerName} label={o.notReceivedLabel} />}
                  {!o.sentClaim && <RemindButton target={{ registrationId: o.registrationId }} canRemind={o.canRemind} remindedText={o.remindedText} />}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>
      {money.comingUp && (
        <Section title={money.comingUp.title}>
          <ul className="divide-y text-sm">
            {money.comingUp.rows.map((o) => (
              <li key={o.bookingId} className="flex flex-col gap-2 py-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
                <span><Who text={o.whoText} row={o} /> · <Link href={`/sessions/${o.sessionId}`} className="hover:underline">{o.sessionTitle}</Link> · {formatDateTime(o.startsAt, tz)}{o.methodText ? ` · ${o.methodText}` : ''}</span>
                <span className="flex flex-wrap items-center gap-2 sm:shrink-0">
                  <span className="font-medium">{formatMoney(o.amountCents)}</span>
                  {o.actions.markPaid && <MarkPaidButton target={{ bookingId: o.bookingId }} confirm={o.markPaidConfirm} methods={o.markPaidMethods} preferred={o.markPaidMethod} label={o.markPaidLabel} />}
                </span>
              </li>
            ))}
          </ul>
        </Section>
      )}
      {!selected && (
        <Section title={MONEY_LINE_LABELS.last30Days} description={money.paidOutsideCents ? `${MONEY_LINE_LABELS.paidOutside} ${formatMoney(money.paidOutsideCents)}` : undefined}>
          <MoneyRowList rows={money.rows} timeZone={tz} empty="No money moved in the last 30 days." />
        </Section>
      )}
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
