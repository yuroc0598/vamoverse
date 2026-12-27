import Link from 'next/link'
import { ChevronRight, MessagesSquare } from 'lucide-react'
import { HistoryBack } from '@/components/history-back'
import { MarkPaidSheetButton } from './mark-paid-sheet'
import { Avatar } from '@/components/avatar'
import { InviteToButton } from '@/components/chat/invite-to'
import { SessionKindChip } from '@/components/session-kind-icon'
import { backTo, withFrom } from '@/lib/back'
import { TYPE_FILL, TYPE_TEXT } from '@/lib/calendar-type-color'
import { ME_LISTS_COPY, ME_PROFILE_COPY, KIND_LABELS, PERSON_COPY as C, followersWord, formatMoney } from '@/lib/format'
import { orNotFound, orNull, requireProviderPage } from '@/web/guards'
import { inviteTargets } from '@/web/links'
import { ask } from '@/web/ask'
import { getClient, getCoachPlayer, getCoachSettings, getPerson, getProgress } from '@/api/sdk.gen'
import { AddToGroupRow } from './add-to-group'
import { moneyFocusHref } from '@/lib/money-focus'
import { HistoryRows, UpcomingRows, markPaidBill, paymentWhen, showAddToGroup } from './rows'
import { MessageButton } from './message-button'
import { NotesForm } from './notes-form'
import { ProgressSection } from './progress-section'

const heading = 'px-1 pb-1 text-[17px] font-[650] text-[#1D2124]'
const card = 'rounded-2xl bg-white px-4'
const padCard = 'rounded-2xl bg-white p-4'
const rowTitle = 'block truncate text-[16px] text-[#1D2124]'
const paymentTitle = 'block text-[16px] leading-snug text-[#1D2124] [display:-webkit-box] [-webkit-line-clamp:2] [-webkit-box-orient:vertical] overflow-hidden'
const rowSub = 'block truncate text-[13px] text-[#646B6F]'
const chevron = <ChevronRight className="h-4 w-4 shrink-0 text-[#a8a9ae]" aria-hidden />

export default async function PersonPage({ params, searchParams }: { params: Promise<{ playerId: string }>; searchParams: Promise<{ from?: string }> }) {
  await requireProviderPage()
  const [{ playerId }, { from }] = await Promise.all([params, searchParams])
  const [p, settings, client, progress] = await Promise.all([
    orNotFound(ask(getCoachPlayer, { path: { playerId } })),
    ask(getCoachSettings),
    ask(getClient, { path: { playerId } }),
    orNull(ask(getProgress, { path: { playerId } })),
  ])
  const person = p.junior ? null : await orNotFound(ask(getPerson, { path: { userId: client.contactUserId } }))
  const targets = await inviteTargets([p.playerId])
  const hitter = !settings.offersCoaching
  const rosterLabel = settings.offersCoaching ? ME_LISTS_COPY.students : ME_LISTS_COPY.players
  const back = backTo(from, { href: '/students', label: rosterLabel }, { '/students': rosterLabel })
  const here = `/people/${playerId}${from ? `?from=${encodeURIComponent(from)}` : ''}`
  const labels: { text: string; href?: string }[] = p.junior
    ? [
        ...(p.age !== null ? [{ text: `Age ${p.age}` }] : []),
        ...(p.rating ? [{ text: p.rating }] : []),
        { text: `Parent: ${p.contactName}`, href: `/players/${client.contactUserId}` },
      ]
    : [person?.roleLabel ?? null, p.rating, person?.city ?? null].filter((l): l is string => Boolean(l)).map((text) => ({ text }))
  const coming = client.lessons
  const past = client.history
  const paid = client.notPaid
  const showAdd = showAddToGroup({ junior: p.junior, connected: person?.follow.connected === true, blocked: p.blocked })
  const inviteClass = 'min-h-11 flex-1 rounded-full border-transparent bg-white/15 text-[15px] text-white'
  return (
    <div data-ep-page="true" className="bg-[#F5F6F6]">
      <div className="bg-[linear-gradient(135deg,#24473B,#54786A)] px-4 pb-10 pt-2">
        <div className="mx-auto w-full max-w-2xl">
          <div className="flex items-center justify-between">
            <HistoryBack href={back.href} label={back.label} />
            {person?.follow.connected === true && <span className="rounded-full bg-white/15 px-3 py-1 text-[13px] font-semibold text-white">{ME_PROFILE_COPY.connected}</span>}
          </div>
          <div className="mt-3 flex items-center gap-4">
            <Avatar name={p.playerName} photoUrl={p.photoUrl} size={84} shape="round" className="shrink-0 ring-2 ring-white" />
            <div className="min-w-0">
              <h1 className="truncate text-[24px] font-[650] leading-tight text-white">{p.playerName}</h1>
              {!p.junior && <p className="mt-0.5 truncate text-[15px] text-white/[0.87]">@{p.contactUsername}</p>}
            </div>
          </div>
          {person?.followCounts !== null && person?.followCounts !== undefined && (
            <p className="mt-3 flex items-center gap-4 text-white">
              <span><span className="text-[18px] font-bold">{person.followCounts.following}</span> <span className="text-[14px]">{ME_PROFILE_COPY.following}</span></span>
              <span><span className="text-[18px] font-bold">{person.followCounts.followers}</span> <span className="text-[14px]">{followersWord(person.followCounts.followers)}</span></span>
            </p>
          )}
          {person?.aboutMe ? <p className="mt-3 whitespace-pre-line text-[15px] leading-snug text-white">{person.aboutMe}</p> : null}
          {labels.length > 0 && (
            <ul className="mt-3 flex flex-wrap gap-2" aria-label="About">
              {labels.map((label) => (
                <li key={label.text} className="flex h-[26px] items-center rounded-[14px] bg-white/10 px-3 text-[13px] font-medium text-white">
                  {label.href ? <Link href={label.href}>{label.text}</Link> : label.text}
                </li>
              ))}
            </ul>
          )}
          {!p.removed && (
            <div className="mt-4 flex gap-2.5">
              <MessageButton playerId={p.threadTarget.playerId} from={here} />
              {p.blocked === 'none' && (
              <InviteToButton playerIds={[p.playerId]} people={[{ playerId: p.playerId, firstName: p.playerName.trim().split(/\s+/)[0]!, payerFirstName: (p.junior ? p.contactName : p.playerName).trim().split(/\s+/)[0]! }]} targets={targets} privateHref={`/people/${playerId}/invite/private`} privateTitle={hitter ? KIND_LABELS.hitting : KIND_LABELS.private} tone="emerald" label={C.inviteToSession} className={inviteClass} />
              )}
            </div>
          )}
        </div>
      </div>
      <div className="-mt-6 rounded-t-[24px] bg-[#F5F6F6] px-4 pb-8 pt-6">
        <div className="mx-auto w-full max-w-2xl space-y-5">
          {client.prepaid && (
            <section aria-label={client.prepaid.title}>
              <h2 className={heading}>{client.prepaid.title}</h2>
              <div className={card}>
                <ul>
                  {client.prepaid.rows.map((r) => (
                    <li key={r.id} className="flex min-h-[60px] items-center gap-3 border-b border-[#ECEEEE] py-2 last:border-b-0">
                      <span className="min-w-0 flex-1">
                        <span className={rowTitle}>{r.label}</span>
                        {r.useByText && <span className={rowSub}>{r.useByText}</span>}
                      </span>
                      <span className="shrink-0 text-[15px] text-[#646B6F]">{r.text}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </section>
          )}
          {progress !== null && <ProgressSection playerId={p.playerId} playerName={p.playerName} progress={progress} hitter={hitter} />}
          <section aria-label={C.upcoming}>
            <h2 className={heading}>{C.upcoming}</h2>
            <div className={card}>
              {coming.length ? (
                <ul>
                  <UpcomingRows rows={coming.slice(0, 3)} here={here} />
                  {coming.length > 3 && (
                    <li>
                      <Link href={withFrom(`/people/${playerId}/upcoming`, here)} className="flex min-h-[44px] items-center justify-between gap-3 text-[16px] text-[#1D2124]">
                        {C.seeAll}
                        {chevron}
                      </Link>
                    </li>
                  )}
                </ul>
              ) : <p className="flex min-h-[60px] items-center text-sm text-[#646B6F]">{C.nothingComingUp}</p>}
            </div>
          </section>
          <section aria-label={C.history}>
            <h2 className={heading}>{C.history}</h2>
            <div className={card}>
              {past.length ? (
                <ul>
                  <HistoryRows rows={past.slice(0, 5)} hitter={hitter} here={here} />
                  {past.length > 5 && (
                    <li>
                      <Link href={withFrom(`/people/${playerId}/history`, here)} className="flex min-h-[44px] items-center justify-between gap-3 text-[16px] text-[#1D2124]">
                        {C.seeAll}
                        {chevron}
                      </Link>
                    </li>
                  )}
                </ul>
              ) : <p className="flex min-h-[60px] items-center text-sm text-[#646B6F]">{hitter ? C.noSessionsYet : C.noHistory}</p>}
            </div>
          </section>
          <section aria-label={C.payments}>
            <h2 className={heading}>{C.payments}</h2>
            <div className={card}>
              {paid && paid.rows.length > 0 ? (
                <ul>
                  {paid.rows.map((r) => {
                    const extra = r as typeof r & { reportedText?: string | null }
                    const focus = moneyFocusHref('/money', r.bookingId, r.registrationId)
                    const words = (
                      <span className="min-w-0 flex-1">
                        <span className={paymentTitle}>{r.title}</span>
                        <span className={rowSub}>{`${paymentWhen(r.whenText)} · ${extra.reportedText ?? C.notPaidRow}`}</span>
                      </span>
                    )
                    return (
                      <li key={r.bookingId ?? r.registrationId} className="border-b border-[#ECEEEE] py-2 last:border-b-0">
                        <div className="flex items-center gap-3">
                          {focus ? (
                            <Link href={focus} className="flex min-w-0 flex-1 items-center gap-3">
                              {words}
                              <span className="shrink-0 text-[15px] text-[#646B6F]">{formatMoney(r.amountCents)}</span>
                              {chevron}
                            </Link>
                          ) : (
                            <>
                              {words}
                              <span className="shrink-0 text-[15px] text-[#646B6F]">{formatMoney(r.amountCents)}</span>
                            </>
                          )}
                        </div>
                        <div className="mt-2">
                          <MarkPaidSheetButton
                            target={r.bookingId ? { bookingId: r.bookingId } : { registrationId: r.registrationId! }}
                            bill={markPaidBill({ title: r.title, day: paymentWhen(r.whenText), childFirst: p.junior ? p.playerName.trim().split(/\s+/)[0]! : null, registration: !r.bookingId })}
                            payerFirst={(p.junior ? p.contactName : p.playerName).trim().split(/\s+/)[0]!}
                            amountCents={r.amountCents} seenCents={r.reportedText ? null : r.amountCents}
                            methods={r.markPaidMethods} />
                        </div>
                      </li>
                    )
                  })}
                </ul>
              ) : <p className="flex min-h-[60px] items-center text-sm text-[#646B6F]">{C.allPaid}</p>}
            </div>
          </section>
          {client.camps.length > 0 && (
            <section aria-label={client.campsTitle}>
              <h2 className={heading}>{client.campsTitle}</h2>
              <div className={card}>
                <ul>
                  {client.camps.map((c) => (
                    <li key={c.eventId} className="border-b border-[#ECEEEE] last:border-b-0">
                      <Link href={withFrom(`/events/${c.eventId}`, here)} className="flex min-h-[60px] items-center gap-3 py-2">
                        <SessionKindChip kind={c.kind} />
                        <span className="min-w-0 flex-1">
                          <span className={rowTitle}>{c.title}</span>
                          <span className={rowSub}>{[c.dateText, c.statusLabel].filter(Boolean).join(' · ')}</span>
                        </span>
                        {chevron}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            </section>
          )}
          {(client.groups.length > 0 || client.groupChats.length > 0 || showAdd) && (
            <section aria-label={C.groups}>
              <h2 className={heading}>{C.groups}</h2>
              <div className={card}>
                <ul>
                  {client.groups.map((g) => (
                    <li key={g.offeringId} className="border-b border-[#ECEEEE] last:border-b-0">
                      <Link href={withFrom(`/offerings/${g.offeringId}`, here)} className="flex min-h-[60px] items-center gap-3 py-2">
                        <SessionKindChip kind="group_lesson" />
                        <span className="min-w-0 flex-1 truncate text-[16px] text-[#1D2124]">{g.title}</span>
                        {chevron}
                      </Link>
                    </li>
                  ))}
                  {client.groupChats.map((c) => (
                    <li key={c.threadId} className="border-b border-[#ECEEEE] last:border-b-0">
                      <Link href={withFrom(`/messages/${c.threadId}`, here)} className="flex min-h-[60px] items-center gap-3 py-2">
                        <span aria-hidden className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${TYPE_FILL.group} ${TYPE_TEXT.group}`}>
                          <MessagesSquare className="h-4 w-4" />
                        </span>
                        <span className="min-w-0 flex-1 truncate text-[16px] text-[#1D2124]">{c.title}</span>
                        {chevron}
                      </Link>
                    </li>
                  ))}
                  {[...client.camps.filter((c) => c.kind === 'camp'), ...client.camps.filter((c) => c.kind === 'tournament')].map((c) => (
                    <li key={c.registrationId} className="border-b border-[#ECEEEE] last:border-b-0">
                      <Link href={withFrom(`/events/${c.eventId}`, here)} className="flex min-h-[60px] items-center gap-3 py-2">
                        <SessionKindChip kind={c.kind} />
                        <span className="min-w-0 flex-1 truncate text-[16px] text-[#1D2124]">{c.title.split(' · ')[0]}</span>
                        {chevron}
                      </Link>
                    </li>
                  ))}
                  {showAdd && (
                    <li className="border-b border-[#ECEEEE] last:border-b-0">
                      <AddToGroupRow chats={client.addableGroupChats} memberUserId={client.contactUserId} memberName={client.contactName} />
                    </li>
                  )}
                </ul>
              </div>
            </section>
          )}
          <section aria-label={C.notes}>
            <h2 className={heading}>{C.notes}</h2>
            <div className={padCard}>
              <NotesForm playerId={p.playerId} notes={p.notes ?? ''} />
            </div>
          </section>
        </div>
      </div>
    </div>
  )
}
