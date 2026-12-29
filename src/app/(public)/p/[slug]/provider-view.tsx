import Link from 'next/link'
import { BadgeCheck, ChevronLeft, ChevronRight, Layers, MapPin, ShieldCheck, Tent, Trophy, Users } from 'lucide-react'
import { BallGlyph, RacketGlyph } from '@/components/session-kind-icon'
import { Avatar } from '@/components/avatar'
import { PhotoZoom } from '@/components/photo-zoom'
import { FollowButton } from '@/components/follow-button'
import { EmptyState } from '@/components/page'
import { Badge } from '@/components/ui/badge'
import { TYPE_FILL, TYPE_TEXT } from '@/lib/calendar-type-color'
import { backTo, safeFrom, withFrom } from '@/lib/back'
import { SESSION_MINE_COPY, COACH_COPY as C, COACHES_COPY as M, FOLLOW_COPY as F, ME_PROFILE_COPY as P, RATING_SYSTEM_LABELS, followersWord, certificationLabel, formatMoney, policyLabel } from '@/lib/format'
import { orNotFound, currentVisitor } from '@/web/guards'
import { businessNow } from '@/web/config'
import { ask } from '@/web/ask'
import { getCoach, getCoachSchedule, getPerson, listCredits, listLedger, listMyCoaches, listPackagePurchases, listPlayers, quotePackage } from '@/api/sdk.gen'
import type { CoachPage, InvitedPlayer, PublicSession } from '@/api/types.gen'
import { invitedStatus } from '@/lib/find-r4'
import { bookedChildName, childBookedLabel, mineOpenedLabel, spotOpenedLabel } from '@/lib/session-child'
import { JoinCrewButton } from './provider-actions'
import { BookByDate } from './book-by-date'
import { PackBuyButton } from './pack-buy'
import { PackPaidNotice, PackReturnSheet } from './pack-return'
import { packSheetProps, type PackSheetProps } from '@/lib/pay-quote'
import { resolvePackReturn } from '@/lib/pack-return'
import { CoachHeaderMessageButton } from './coach-buttons'
import { CoachMenu } from './coach-menu'

type Visitor = Awaited<ReturnType<typeof currentVisitor>>

async function viewer(actor: Visitor, providerId: string) {
  if (!actor) return { signedIn: false, joined: false, isSelf: false }
  const coaches = await ask(listMyCoaches).then((answer) => answer.items)
  const isSelf = actor.providerId === providerId
  return { signedIn: true, joined: isSelf || coaches.some((c) => c.providerId === providerId), isSelf }
}

type Mine = keyof typeof SESSION_MINE_COPY
function mineBadge(s: PublicSession) {
  const mine: Mine | null = s.mine ?? null
  if (!mine) return undefined
  const opened = mineOpenedLabel(s)
  if (opened) return <Badge variant="muted">{opened}</Badge>
  const child = mine === 'booked' ? childBookedLabel(s.mineChild) : null
  return <Badge variant={mine === 'booked' ? 'success' : 'muted'}>{child ?? SESSION_MINE_COPY[mine]}</Badge>
}

const KIND_ICON = { lesson: RacketGlyph, group: Users, hitting: BallGlyph } as const

function classDay(next: PublicSession): string {
  const parts = new Intl.DateTimeFormat('en-US', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: next.timezone }).formatToParts(new Date(next.startsAt))
  const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? ''
  return `${get('year')}-${get('month')}-${get('day')}`
}

type Listed = { playerId: string; name: string }

function campWho(camp: { kind: 'camp' | 'tournament'; enrolled: Listed[]; offeredPlayers: Listed[]; invitedPlayers: InvitedPlayer[] }, selfId: string | null): string | null {
  if (camp.offeredPlayers.length > 0) return spotOpenedLabel(camp.offeredPlayers.filter((p) => p.playerId !== selfId).map((p) => p.name.trim().split(/\s+/)[0] || p.name))
  if (camp.invitedPlayers.length > 0) return invitedStatus(camp, camp.invitedPlayers.map((p) => p.playerId).filter((id) => id !== selfId))
  if (camp.enrolled.length === 0) return null
  if (camp.enrolled.length === 1 && selfId !== null && camp.enrolled[0].playerId === selfId) return C.youIn
  const firsts = camp.enrolled.map((p) => p.name.trim().split(/\s+/)[0] || p.name)
  const entered = camp.kind === 'tournament'
  if (firsts.length === 1) return (entered ? C.entered : C.childIn).replace('{name}', firsts[0])
  const names = firsts.length === 2 ? firsts.join(' and ') : `${firsts.slice(0, -1).join(', ')} and ${firsts[firsts.length - 1]}`
  return (entered ? C.childrenEntered : C.childrenIn).replace('{names}', names)
}

function classTail(next: PublicSession): string {
  const opened = mineOpenedLabel(next)
  if (opened) return opened
  if (next.mine === 'booked') {
    const first = bookedChildName(next)
    return first ? C.childIn.replace('{name}', first) : C.booked
  }
  if (next.mine === 'waitlisted') return C.waitlist
  if (next.mine === 'invited') return C.invited
  const left = next.capacity - next.seatsTaken
  if (left <= 0) return C.fullSpots
  return left === 1 ? C.oneSpotLeft : C.spotsLeft.replace('{n}', String(left))
}

const PACK_KIND: Record<string, string> = { private: C.private, group: C.group, semi_private: C.group, hitting: C.hitting }

export async function ProviderView({ slug, invite, owner = false, from, forParam, packParam, paymentParam }: { slug: string; invite: string | null; owner?: boolean; from?: string | null; forParam?: string | null; packParam?: string | null; paymentParam?: string | null }) {
  const actor = await currentVisitor()
  const page = await orNotFound(ask(getCoach, { path: { slug } }))
  const schedule = await orNotFound(ask(getCoachSchedule, { path: { slug } }))
  const provider = page.provider
  const sessions = schedule.sessions
  const camps = page.camps
  const classesShown = owner || (page as CoachPage & { classesShown?: boolean | null }).classesShown !== false
  const courts = page.courts
  const prices = page.prices
  const groups = page.groups
  const packages = page.packs
  const signedOutNote = schedule.signedOutNote
  const blocked = schedule.blocked
  const [me, person, juniors] = await Promise.all([
    viewer(actor, provider.id),
    actor !== null ? ask(getPerson, { path: { userId: page.userId } }).catch(() => null) : Promise.resolve(null),
    actor !== null ? ask(listPlayers, {}).then((answer) => answer.items.filter((p) => p.id !== actor.playerId).map((p) => p.id)).catch((): string[] => []) : Promise.resolve([] as string[]),
  ])
  const forChild = forParam && juniors.includes(forParam) ? forParam : null
  const forSuffix = forChild ? `&for=${forChild}` : null
  const bookHref = `/p/${slug}/book${forChild ? `?for=${forChild}` : ''}`
  const first = provider.displayName.trim().split(/\s+/)[0] || provider.displayName
  const coachTitles = provider.offersCoaching
  const whereTitle = (coachTitles ? C.whereTeaches : C.whereHits).replace('{name}', first)
  const offersTitle = C.whatOffers.replace('{name}', first)
  const packsTitle = coachTitles ? C.lessonPacks : C.hittingPacks
  const back = backTo(safeFrom(from), { href: '/find', label: '' })
  const rating = provider.ratings[0]
  const labels = [provider.roleLabel, rating ? `${RATING_SYSTEM_LABELS[rating.system]} ${rating.value}` : null, provider.homeArea].filter((v): v is string => v !== null && v !== '')
  const isBlocked = blocked !== 'none'
  const rel = page.follow ? { following: page.follow.following, followedBy: page.follow.followedBy, connected: page.follow.connected } : null
  const rateKind = (label: string): 'lesson' | 'group' | 'hitting' => label === 'Private' || label === 'Junior private' ? 'lesson' : label === 'Paid hitting' ? 'hitting' : 'group'
  const rateLabel = (label: string, minutes: number | null): string => {
    if (label === 'Group, up to 4 players') return C.groupTwo
    return minutes ? `${label} ${minutes} min` : label
  }
  const rates = prices.map((p) => ({ label: rateLabel(p.label, p.durationMinutes), text: p.priceText, perPlayer: rateKind(p.label) === 'group', kind: rateKind(p.label) }))
  const credits = me.signedIn ? await ask(listCredits).then((answer) => answer.items).catch((): [] => []) : []
  const prepaid = credits.filter((c) => c.providerId === provider.id).reduce((n, c) => n + c.creditsTotal - c.creditsUsed, 0)
  let packSheet: { sheet: PackSheetProps; stopped: { reason: string; lines: string[] } | null; notice: string | null; hidePay: boolean } | null = null
  let packPaid: string | null = null
  if (packParam && actor) {
    try {
      const purchase = await ask(listPackagePurchases, {}).then((answer) => answer.items.find((p) => p.id === packParam) ?? null)
      const ledger = !purchase && paymentParam !== 'cancelled'
        ? await ask(listLedger, {}).then((answer) => answer.completed.flatMap((m) => m.rows).find((r) => r.kind === 'purchase' && r.ref === packParam) ?? null).catch(() => null)
        : null
      const decided = resolvePackReturn(paymentParam === 'cancelled', purchase ? { id: purchase.id, packageId: purchase.packageId, paymentStopped: purchase.paymentStopped ? { reason: purchase.paymentStopped.reason, lines: purchase.paymentStopped.lines } : null } : null, ledger ? { title: ledger.title, lessonsLeft: ledger.lessonsLeft } : null)
      if (decided && decided.state === 'paid') {
        packPaid = C.packBought.replace('{name}', decided.name).replace('{left}', String(decided.left))
      } else if (decided && purchase) {
        const quote = await ask(quotePackage, { path: { packageId: purchase.packageId } })
        packSheet = {
          sheet: packSheetProps(quote, { coachFirst: first, now: businessNow(), timeZone: provider.timezone }),
          stopped: decided.state === 'changed' ? decided.stopped : null,
          notice: decided.state === 'closed' ? C.packNotFinished : decided.state === 'checking' ? C.packChecking : null,
          hidePay: decided.state === 'checking',
        }
      }
    } catch {
      packSheet = null
      packPaid = null
    }
  }
  const byId = new Map(sessions.map((s) => [s.id, s]))
  const classes = groups.map((g) => ({ group: g, next: g.nextSessionId ? byId.get(g.nextSessionId) ?? null : null }))
  const intro = provider.bio ?? provider.aboutMe
  return (
    <div data-ep-page className="min-h-[100dvh] bg-[#F5F6F6] md:min-h-screen">
      <div className="bg-[linear-gradient(135deg,#24473B,#4F7463)] px-[18px] pb-10 pt-4 sm:px-8">
        <div className="mx-auto w-full max-w-[688px]">
          <div className="mb-4 flex items-center justify-between">
            <a href={back.href} data-log="coachPage.back" aria-label="Back"
              className="flex h-11 w-11 items-center justify-center rounded-full text-white">
              <ChevronLeft className="h-6 w-6" aria-hidden />
            </a>
            <div className="flex items-center gap-1">
              {me.signedIn && !me.isSelf && !isBlocked && rel?.following === true && (
                <FollowButton userId={page.userId} name={provider.displayName} variant="corner" log="coachPage.follow"
                  initial={rel} />
              )}
              <CoachMenu title={provider.displayName} slug={provider.slug} isSelf={me.isSelf && !owner} />
            </div>
          </div>
          <div className="flex items-center gap-4">
            {me.isSelf || owner ? (
              <Avatar name={provider.displayName} photoUrl={provider.avatarUrl} size={84} shape="round" className="shrink-0 ring-2 ring-white" />
            ) : (
              <PhotoZoom name={provider.displayName} photoUrl={provider.avatarUrl} size={84} className="ring-2 ring-white" log="coachPage.photo" />
            )}
            <div className="min-w-0">
              <h1 className="truncate text-[24px] font-[650] leading-tight tracking-[-0.01em] text-white">{provider.displayName}</h1>
              <p className="mt-0.5 truncate text-[15px] text-white/[0.87]">@{provider.username}</p>
            </div>
          </div>
          {person?.followCounts && (
            <p className="mt-3 flex items-center gap-4 text-white">
              <span><span className="text-[18px] font-bold">{person.followCounts.following}</span> <span className="text-[14px]">{P.following}</span></span>
              <span><span className="text-[18px] font-bold">{person.followCounts.followers}</span> <span className="text-[14px]">{followersWord(person.followCounts.followers)}</span></span>
            </p>
          )}
          {intro ? <p className="mt-3 whitespace-pre-line text-[15px] leading-snug text-white">{intro}</p> : null}
          {labels.length > 0 && (
            <ul className="mt-3 flex flex-wrap gap-2" aria-label="About">
              {labels.map((label) => (
                <li key={label} className="flex h-[26px] items-center rounded-[14px] bg-white/10 px-3 text-[13px] font-medium text-white">{label}</li>
              ))}
            </ul>
          )}
          {!me.isSelf && (
            <div className="mt-4 flex gap-2.5">
              {!isBlocked && (
                <Link href={bookHref} data-log="coachPage.book"
                  className="flex h-11 min-w-0 flex-1 items-center justify-center rounded-full bg-white text-[15px] font-semibold text-[#24473B] md:max-w-[205px]">
                  {C.book}
                </Link>
              )}
              {me.signedIn && rel && !isBlocked && !rel.following && (
                <FollowButton userId={page.userId} name={provider.displayName} variant="coach" log="coachPage.follow" initial={rel} />
              )}
              {me.signedIn && isBlocked && (
                <FollowButton userId={page.userId} name={provider.displayName} variant="coach" log="coachPage.follow" blocked initial={rel ?? { following: false, followedBy: false, connected: false }} />
              )}
              {!me.signedIn && (
                <Link href={`/login?next=${encodeURIComponent(`/p/${provider.slug}`)}`} data-log="coachPage.follow"
                  className="flex h-11 min-w-0 flex-1 items-center justify-center rounded-full bg-white/15 text-[15px] font-semibold text-white md:max-w-[205px]">
                  {F.follow}
                </Link>
              )}
              {me.signedIn && !isBlocked && <CoachHeaderMessageButton providerId={provider.id} white={false} />}
              {!me.signedIn && (
                <Link href={`/login?next=${encodeURIComponent(`/p/${provider.slug}`)}`} data-log="coachPage.message"
                  className="flex h-11 min-w-0 flex-1 items-center justify-center rounded-full bg-white/15 text-[15px] font-semibold text-white md:max-w-[205px]">
                  {M.message}
                </Link>
              )}
            </div>
          )}
          {!me.signedIn && signedOutNote ? <p className="mt-3 text-sm text-white/[0.87]">{signedOutNote}</p> : null}
        </div>
      </div>
      <div className="-mt-5 rounded-t-[22px] bg-[#F5F6F6] px-4 pb-8 pt-5">
        <div className="mx-auto w-full max-w-[688px] space-y-5">
          {invite && !me.joined && !me.isSelf && (
            <div className="rounded-2xl bg-white p-4">
              <JoinCrewButton coachName={provider.displayName} slug={provider.slug} inviteCode={invite} signedIn={me.signedIn} joined={me.joined} isSelf={me.isSelf} />
            </div>
          )}
          {courts.length > 0 && (
            <section>
              <h2 className="mb-2 text-[17px] font-[650] text-[#1D2124]">{whereTitle}</h2>
              <ul className="overflow-hidden rounded-2xl bg-white py-2">
                {courts.map((c, i) => (
                  <li key={c.id}>
                    {i > 0 && <div className="ml-[62px] border-t border-[#ECEEEE]" aria-hidden />}
                    <Link href={bookHref} data-log="coachPage.court"
                      className="flex min-h-[56px] items-center gap-3 px-4 py-2">
                      <span className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full bg-[#ECEEED]" aria-hidden>
                        <MapPin className="h-[18px] w-[18px] text-[#24473B]" aria-hidden />
                      </span>
                      <span className="min-w-0 flex-1 text-[17px] leading-snug text-[#1D2124]">{c.name}</span>
                      <ChevronRight className="h-5 w-5 shrink-0 text-[#B9BFC2]" aria-hidden />
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {rates.length > 0 && (
            <section>
              <h2 className="mb-2 text-[17px] font-[650] text-[#1D2124]">{offersTitle}</h2>
              <div className="overflow-hidden rounded-2xl bg-white py-2">
                <ul>
                  {rates.map((r, i) => {
                    const Icon = KIND_ICON[r.kind]
                    return (
                      <li key={r.label}>
                        {i > 0 && <div className="ml-[62px] border-t border-[#ECEEEE]" aria-hidden />}
                        <Link href={bookHref} data-log="coachPage.offer" className="flex min-h-[56px] items-center gap-3 px-4 py-2">
                          <span className={`flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full ${TYPE_FILL[r.kind]} ${TYPE_TEXT[r.kind]}`} aria-hidden>
                            <Icon className="h-[18px] w-[18px]" aria-hidden />
                          </span>
                          <span className="min-w-0 flex-1 text-[16px] text-[#1D2124]">{r.label}</span>
                          <span className="shrink-0 text-[15px] text-[#646B6F]">{r.text}{r.perPlayer ? ` ${C.perPlayer}` : ''}</span>
                          <ChevronRight className="h-5 w-5 shrink-0 text-[#B9BFC2]" aria-hidden />
                        </Link>
                      </li>
                    )
                  })}
                </ul>
                <p className="px-4 pb-2 pt-1 text-[13px] text-[#646B6F]">{policyLabel(provider.cancelWindowHours, provider.lateCancelFeePct, provider.noShowFeePct)}</p>
              </div>
            </section>
          )}
          {(packages.length > 0 || prepaid > 0) && (
            <section>
              <h2 className="mb-2 text-[17px] font-[650] text-[#1D2124]">{packsTitle}</h2>
              <div className="overflow-hidden rounded-2xl bg-white py-2">
                {prepaid > 0 && <p className="px-4 pb-1 pt-1 text-[15px] text-[#1D2124]">{C.prepaidLeft.replace('{n}', String(prepaid)).replace('{name}', first)}</p>}
                {provider.acceptsPayments && (
                <ul>
                  {packages.map((p, i) => {
                    const kinds = p.kinds.map((k) => PACK_KIND[k] ?? k)
                    const sub = [
                      kinds.length > 1 ? kinds.join(' · ') : null,
                      p.durationMinutes !== null ? `${p.durationMinutes} min` : null,
                      p.validDays !== null && p.validDays > 0 ? C.validMonths.replace('{n}', String(Math.round(p.validDays / 30))) : null,
                      p.credits > 0 ? C.perLesson.replace('{amount}', formatMoney(Math.round(p.priceCents / p.credits))) : null,
                    ].filter((v): v is string => v !== null).join(' · ')
                    return (
                      <li key={p.id}>
                        {i > 0 && <div className="ml-[62px] border-t border-[#ECEEEE]" aria-hidden />}
                        <div className="flex min-h-[56px] items-center gap-3 px-4 py-2">
                          <span className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full bg-[#ECEEED]" aria-hidden>
                            <Layers className="h-[18px] w-[18px] text-[#24473B]" aria-hidden />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block text-[16px] leading-snug text-[#1D2124]">{p.name}</span>
                            {sub !== '' && <span className="block text-[13px] text-[#646B6F]">{sub}</span>}
                          </span>
                          <span className="shrink-0 text-[15px] text-[#646B6F]">{formatMoney(p.priceCents)}</span>
                          <PackBuyButton packageId={p.id} slug={provider.slug} signedIn={me.signedIn} coachFirst={first} nowMs={businessNow().getTime()} timeZone={provider.timezone} />
                        </div>
                      </li>
                    )
                  })}
                </ul>
                )}
              </div>
            </section>
          )}
          {provider.certifications.length > 0 && (
            <section>
              <h2 className="mb-2 text-[17px] font-[650] text-[#1D2124]">{C.credentials}</h2>
              <div className="overflow-hidden rounded-2xl bg-white py-2">
                <ul>
                  {provider.certifications.map((c, i) => (
                    <li key={`${i}-${c.name}-${c.level ?? ''}-${c.yearEarned}`}>
                      {i > 0 && <div className="ml-[62px] border-t border-[#ECEEEE]" aria-hidden />}
                      <div className="flex min-h-[56px] items-center gap-3 px-4 py-2">
                        <span className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full bg-[#E8F1EC]" aria-hidden>
                          <BadgeCheck className="h-[18px] w-[18px] text-[#4F7463]" aria-hidden />
                        </span>
                        <span className="min-w-0 flex-1 text-[17px] text-[#1D2124]">{certificationLabel(c)}</span>
                        {c.proofUrl && <a href={c.proofUrl} target="_blank" rel="noreferrer nofollow" data-log="coachPage.proof" className="relative shrink-0 text-[15px] font-medium text-[#24473B] after:absolute after:left-1/2 after:top-1/2 after:h-11 after:min-w-11 after:-translate-x-1/2 after:-translate-y-1/2 after:content-['']">Proof</a>}
                      </div>
                    </li>
                  ))}
                </ul>
                {provider.safetyVerified && (
                  <p className="flex items-center gap-1.5 px-4 pb-2 pt-1 text-[13px] text-[#646B6F]">
                    <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden />{C.safety}
                  </p>
                )}
              </div>
            </section>
          )}
          {classesShown ? (
          (classes.length > 0 || camps.length > 0) && (
            <section>
              <h2 className="mb-2 text-[17px] font-[650] text-[#1D2124]">{C.openClasses}</h2>
              <ul className="overflow-hidden rounded-2xl bg-white py-2">
                {classes.map(({ group, next }, i) => (
                  <li key={group.offeringId}>
                    {i > 0 && <div className="ml-[62px] border-t border-[#ECEEEE]" aria-hidden />}
                    <Link href={group.nextSessionId ? (next ? withFrom(`/s/${next.id}?date=${classDay(next)}${forSuffix ?? ''}`, `/p/${slug}`) : withFrom(bookHref, `/p/${slug}`)) : withFrom(bookHref, `/p/${slug}`)} data-log="coachPage.class" className="flex min-h-[56px] items-center gap-3 px-4 py-2">
                      <span className={`flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full ${TYPE_FILL.group} ${TYPE_TEXT.group}`} aria-hidden>
                        <Users className="h-[18px] w-[18px]" aria-hidden />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-[16px] leading-snug text-[#1D2124]">{group.title}</span>
                        <span className="block text-[13px] text-[#646B6F]">{group.subtitle}</span>
                        <span className="block text-[13px] text-[#646B6F]">{next ? `${classTail(next)} · ` : ''}{group.priceText} {C.perPlayer}</span>
                      </span>
                      <ChevronRight className="h-5 w-5 shrink-0 text-[#B9BFC2]" aria-hidden />
                    </Link>
                  </li>
                ))}
                {camps.map((camp) => {
                  const who = campWho(camp, actor?.playerId ?? null)
                  return (
                  <li key={`${camp.kind}:${camp.eventId ?? camp.title}`}>
                    <div className="ml-[62px] border-t border-[#ECEEEE]" aria-hidden />
                    <Link href={camp.link} data-log="coachPage.camp" className="flex min-h-[56px] items-center gap-3 px-4 py-2">
                      <span className={`flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full ${TYPE_FILL[camp.kind]} ${TYPE_TEXT[camp.kind]}`} aria-hidden>
                        {camp.kind === 'camp' ? <Tent className="h-[18px] w-[18px]" aria-hidden /> : <Trophy className="h-[18px] w-[18px]" aria-hidden />}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-[16px] leading-snug text-[#1D2124]">{camp.title}</span>
                        <span className="block text-[13px] text-[#646B6F]">{camp.whenText}</span>
                        <span className="block text-[13px] text-[#646B6F]">{who ? `${who} · ${camp.priceText}` : `${camp.priceText}${camp.spotsText ? ` · ${camp.spotsText}` : ''}`}</span>
                      </span>
                      <ChevronRight className="h-5 w-5 shrink-0 text-[#B9BFC2]" aria-hidden />
                    </Link>
                  </li>
                  )
                })}
                <li>
                  <div className="ml-[62px] border-t border-[#ECEEEE]" aria-hidden />
                  <Link href={bookHref} data-log="coachPage.fullCalendar" className="flex min-h-[56px] items-center gap-3 px-4 py-2">
                    <span className="min-w-0 flex-1 text-[16px] text-[#1D2124]">{C.fullCalendar}</span>
                    <ChevronRight className="h-5 w-5 shrink-0 text-[#B9BFC2]" aria-hidden />
                  </Link>
                </li>
              </ul>
            </section>
          )
          ) : (
            <ul className="overflow-hidden rounded-2xl bg-white py-2">
              <li>
                <Link href={bookHref} data-log="coachPage.fullCalendar" className="flex min-h-[56px] items-center gap-3 px-4 py-2">
                  <span className="min-w-0 flex-1 text-[16px] text-[#1D2124]">{C.fullCalendar}</span>
                  <ChevronRight className="h-5 w-5 shrink-0 text-[#B9BFC2]" aria-hidden />
                </Link>
              </li>
            </ul>
          )}

          {classesShown && (
          <section id="book">
            <h2 className="mb-2 text-[17px] font-[650] text-[#1D2124]">{C.fullCalendar}</h2>
            {sessions.length === 0 ? (
              <EmptyState title="No open lessons right now" description="Check back soon, or message the coach after signing in." />
            ) : (
              <BookByDate sessions={sessions.map((s) => ({ ...s, aside: mineBadge(s) }))} forPlayerId={forChild} fromPath={`/p/${slug}`} />
            )}
          </section>
          )}
          {!provider.offersCoaching && provider.offersHitting && (
            <p className="px-1 text-[13px] text-[#646B6F]">{C.hittingNote}</p>
          )}
        </div>
      </div>
      {packPaid && <PackPaidNotice text={packPaid} clearHref={`/p/${slug}`} />}
      {packSheet && <PackReturnSheet sheet={packSheet.sheet} stopped={packSheet.stopped} topNotice={packSheet.notice} hidePay={packSheet.hidePay} clearHref={`/p/${slug}`} />}
    </div>
  )
}
