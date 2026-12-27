import Link from 'next/link'
import { PageHeader, Section } from '@/components/page'
import { StartThreadButton } from '@/components/start-thread-button'
import { formatMoney, ME_LISTS_COPY, STUDENT_COPY } from '@/lib/format'
import { BackLink } from '@/components/back-to-me'
import { Avatar } from '@/components/avatar'
import { orNotFound, requireProviderPage } from '@/web/guards'
import { ask } from '@/web/ask'
import { getClient, getCoachSettings } from '@/api/sdk.gen'
import { FixPaidButton, MarkPaidButton } from '../../money/remind-button'

export default async function StudentPage({ params }: { params: Promise<{ id: string }> }) {
  await requireProviderPage()
  const { id } = await params
  const [s, settings] = await Promise.all([orNotFound(ask(getClient, { path: { playerId: id } })), ask(getCoachSettings)])
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <BackLink href="/students" label={settings.offersCoaching ? ME_LISTS_COPY.students : ME_LISTS_COPY.players} />
      <Avatar name={s.playerName} photoUrl={s.photoUrl} size={56} />
      <PageHeader title={s.playerName} description={s.junior ? `${s.age !== null ? `${s.age} · ` : ''}parent ${s.contactName}` : undefined}
        actions={<StartThreadButton target={s.threadTarget} label={s.junior ? `Message ${s.contactName}` : `Message ${s.playerName}`} />} />
      {s.notPaid && (
        <Section title={`${STUDENT_COPY.notPaidTitle} · ${formatMoney(s.notPaid.amountCents)}`}>
          <ul className="divide-y text-sm">
            {s.notPaid.rows.map((r) => (
              <li key={r.bookingId ?? r.registrationId} className="flex flex-wrap items-center justify-between gap-3 py-2">
                <span>{r.title}<span className="block text-xs text-muted-foreground">{r.whenText}</span></span>
                <span className="flex items-center gap-2"><span className="font-medium">{formatMoney(r.amountCents)}</span>
                  {r.markPaidMethods.length > 0 && <MarkPaidButton target={r.bookingId ? { bookingId: r.bookingId } : { registrationId: r.registrationId! }} confirm={r.markPaidConfirm} methods={r.markPaidMethods} preferred={r.markPaidMethod} seenCents={r.reportedText ? undefined : r.amountCents} />}</span>
              </li>
            ))}
          </ul>
        </Section>
      )}
      {s.paid && (
        <Section title={s.paid.title}>
          <ul className="divide-y text-sm">
            {s.paid.rows.map((r) => (
              <li key={r.bookingId ?? r.registrationId} className="flex flex-wrap items-center justify-between gap-3 py-2">
                <span>{r.title}<span className="block text-xs text-muted-foreground">{r.whenText}</span></span>
                <span className="flex items-center gap-2 text-muted-foreground">{r.text}{r.fix && <FixPaidButton fix={r.fix} />}</span>
              </li>
            ))}
          </ul>
        </Section>
      )}
      <Section title={s.comingUp?.title ?? STUDENT_COPY.lessonsTitle}>
        {s.comingUp ? (
          <ul className="divide-y text-sm">
            {s.comingUp.rows.map((r) => (
              <li key={r.bookingId ?? r.sessionId} className="flex flex-wrap items-center justify-between gap-3 py-2">
                <Link href={`/sessions/${r.sessionId}`} className="hover:underline">{r.title}<span className="block text-xs text-muted-foreground">{r.whenText} · {r.statusLabel}</span></Link>
                <span className="flex items-center gap-2">
                  {r.paymentText && <span className={r.amountCents > 0 ? 'font-medium' : 'text-xs text-muted-foreground'}>{r.paymentText}</span>}
                  {r.markPaidConfirm && r.bookingId && <MarkPaidButton target={{ bookingId: r.bookingId }} confirm={r.markPaidConfirm} methods={r.markPaidMethods} preferred={r.markPaidMethod} seenCents={r.amountCents} />}
                </span>
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-muted-foreground">No lessons booked.</p>}
      </Section>
      {s.camps.length > 0 && (
        <Section title={s.campsTitle}>
          <ul className="divide-y text-sm">
            {s.camps.map((c) => (
              <li key={c.registrationId}><Link href={`/events/${c.eventId}?tab=signups`} className="flex justify-between gap-3 py-2 hover:underline">
                <span>{c.title}<span className="block text-xs text-muted-foreground">{c.dateText}</span></span>
                <span className="text-xs text-muted-foreground">{c.statusLabel}</span>
              </Link></li>
            ))}
          </ul>
        </Section>
      )}
    </div>
  )
}
