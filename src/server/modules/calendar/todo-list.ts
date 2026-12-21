import { formatMoney, KIND_LABELS, type OfferingKind, PAY_METHOD_LABELS, TODO_COPY, TODO_LIST_COPY as T, TODO_THREAD_COPY } from '@/lib/format'
import { formatDateTime, formatTime } from '@/lib/time'
import { maybeOne, type Db } from '../../db'
import { businessNow } from '../../business-clock'
import type { Actor } from '../users/accounts'
import { openClaimChecks } from '../payments/claim-checks'
import { readClaims } from '../payments/claims-list'
import { pendingGroups } from '../payments/order-status'
import { toPayRead } from '../payments/to-pay'
import { daysText, lessonsNoun } from '../schedule/series-notice'
import { getSession } from '../schedule/sessions'
import { admitTexts } from '../bookings/queries'
import { COACH_ADULT_PHOTO_SQL, COACH_CONNECTED_PAYER_PHOTO_SQL, COACH_PAYER_PHOTO_SQL } from '../users/players'
import { regDaysSql } from '../events/coverage'

interface Action {
  key: string
  label: string
  style: 'primary' | 'secondary'
  command: string | null
  input: Record<string, unknown> | null
  path: string | null
  confirm: { text: string; confirmLabel: string } | null
}

export interface TodoCard { id: string; kind: string; text: string; detail?: string | null; badge: boolean; actions: Action[]; path: string; person: TodoPerson | null }

export interface TodoCardX extends TodoCard { r6: { title: string; context: string; pending?: string | null } }

const whoName = (self: boolean, name: string) => (self ? T.you : first(name))

const run = (key: string, label: string, command: string, input: Record<string, unknown>, style: Action['style'] = 'primary', confirm: Action['confirm'] = null): Action =>
  ({ key, label, style, command, input, path: null, confirm })
const open = (key: string, label: string, path: string, style: Action['style'] = 'primary'): Action => ({ key, label, style, command: null, input: null, path, confirm: null })
const first = (name: string) => name.trim().split(/\s+/)[0] || name
const when = (at: Date, tz: string) => formatDateTime(at, tz)

const shortTime = (at: Date, tz: string) => formatTime(at, tz).replace(/\u202f/g, ' ').replace(':00 ', ' ')

interface TodoPerson { name: string; photoUrl: string | null }
const person = (name: string | null | undefined, photoUrl: string | null | undefined): TodoPerson | null => (name ? { name: first(name), photoUrl: photoUrl ?? null } : null)

const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

function seriesInviteText(series: { startsAt: Date; timezone: string; kind: OfferingKind; everyWeeks: number | null }[], coach: string, who: string): string {
  const { timezone, kind, everyWeeks } = series[0]
  const weekdays = [...new Set(series.map((b) => WEEKDAY.indexOf(new Intl.DateTimeFormat('en-US', { timeZone: timezone, weekday: 'short' }).format(new Date(b.startsAt)))))].sort((a, z) => a - z)
  const lessons = (everyWeeks ?? 1) > 1 ? T.everyWeeks.replace('{n}', String(everyWeeks)) : T.weekly
  return T.invitedSeries.replace('{coach}', coach).replace('{who}', who).replace('{lessons}', lessons.replace('{lessons}', lessonsNoun(kind)))
    .replace('{days}', daysText(weekdays, true)).replace('{date}', formatDateTime(series[0].startsAt, timezone, { weekday: undefined, hour: undefined, minute: undefined }))
}

function payWhat(item: { title: string; whose: string }, soloKid: string | undefined, generic: boolean): string {
  const title = generic ? `${item.title.charAt(0).toLowerCase()}${item.title.slice(1)}` : item.title
  if (!soloKid) return item.whose ? `${title} (${item.whose})` : generic && title === 'private lesson' ? `a ${title}` : title
  const kid = first(soloKid)
  const owns = new RegExp(`^${kid.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[’']s\\s`, 'i')
  return owns.test(title) ? title : `${T.kids.replace('{kid}', kid)} ${title}`
}

const civilDay = (date: string) => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(`${date}T00:00:00Z`))

const fill = (template: string, values: Record<string, string>) => template.replace(/\{(coach|fee|amount|what|date)\}/g, (token, key: string) => (Object.hasOwn(values, key) ? values[key] : token))

async function payDays(db: Db, bookingIds: string[], members: Map<string, string[]>): Promise<Map<string, string>> {
  const days = new Map<string, string>()
  if (bookingIds.length) {
    const rows = await db.query<{ id: string; startsAt: Date; timezone: string }>(
      `SELECT b.id, s.starts_at AS "startsAt", o.timezone FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id WHERE b.id = ANY($1::text[])`, [bookingIds])
    for (const r of rows) days.set(r.id, formatDateTime(r.startsAt, r.timezone, { hour: undefined, minute: undefined }))
  }
  const registrationIds = [...new Set([...members.values()].flat())]
  if (registrationIds.length) {
    const rows = await db.query<{ id: string; day: string | null }>(
      `SELECT r.id, (SELECT min(d.date)::text FROM event_days d WHERE d.id = ANY(${regDaysSql('r', 'o')}) AND d.status = 'scheduled') AS day
       FROM event_registrations r JOIN event_options o ON o.id = r.option_id WHERE r.id = ANY($1::text[])`, [registrationIds])
    const own = new Map(rows.map((r) => [r.id, r.day]))
    for (const [key, ids] of members) {
      const first = ids.flatMap((id) => (own.get(id) ? [own.get(id)!] : [])).sort()[0]
      if (first) days.set(key, civilDay(first))
    }
  }
  return days
}

function claimDate(days: Map<string, string>, bookingIds: string[], registrationIds: string[]): string | null {
  const distinct = [...new Set([...bookingIds, ...registrationIds].flatMap((id) => (days.get(id) ? [days.get(id)!] : [])))]
  return distinct.length === 1 ? distinct[0] : null
}

async function genericTitles(db: Db, bookingIds: string[]): Promise<Set<string>> {
  if (!bookingIds.length) return new Set()
  const rows = await db.query<{ id: string; kind: OfferingKind; title: string }>(
    `SELECT b.id, o.kind, o.title FROM bookings b JOIN offerings o ON o.id = b.offering_id WHERE b.id = ANY($1::text[])`, [bookingIds])
  return new Set(rows.filter((r) => r.title === KIND_LABELS[r.kind]).map((r) => r.id))
}

async function coachPhotos(db: Db, bookingIds: string[], registrationIds: string[]): Promise<Map<string, string | null>> {
  if (!bookingIds.length && !registrationIds.length) return new Map()
  const rows = await db.query<{ id: string; photo: string | null }>(
    `SELECT b.id, u.avatar_url AS photo FROM bookings b JOIN providers pr ON pr.id = b.provider_id JOIN users u ON u.id = pr.user_id WHERE b.id = ANY($1::text[])
     UNION ALL
     SELECT r.id, u.avatar_url AS photo FROM event_registrations r JOIN events e ON e.id = r.event_id JOIN providers pr ON pr.id = e.creator_provider_id JOIN users u ON u.id = pr.user_id WHERE r.id = ANY($2::text[])`,
    [bookingIds, registrationIds])
  return new Map(rows.map((r) => [r.id, r.photo]))
}

export interface PayerArt { payerId: string; photo: string | null }

const payerArt = (provider: string, p: string, payer: string) => `COALESCE(${COACH_PAYER_PHOTO_SQL(provider, p, payer)}, ${COACH_CONNECTED_PAYER_PHOTO_SQL(provider, payer)})`

async function payerPhotos(db: Db, providerId: string, bookingIds: string[], registrationIds: string[]): Promise<Map<string, PayerArt>> {
  if (!bookingIds.length && !registrationIds.length) return new Map()
  const rows = await db.query<{ id: string; payerId: string; photo: string | null }>(
    `SELECT b.id, pu.id AS "payerId", ${payerArt('b.provider_id', 'p', 'pu')} AS photo FROM bookings b JOIN users pu ON pu.id = b.booked_by_user_id LEFT JOIN players p ON p.id = b.player_id
     WHERE b.provider_id = $1 AND b.id = ANY($2::text[])
     UNION ALL
     SELECT r.id, pu.id AS "payerId", ${payerArt('e.creator_provider_id', 'p', 'pu')} AS photo FROM event_registrations r JOIN events e ON e.id = r.event_id JOIN users pu ON pu.id = r.booked_by_user_id LEFT JOIN players p ON p.id = r.player_id
     WHERE e.creator_provider_id = $1 AND r.id = ANY($3::text[])`,
    [providerId, bookingIds, registrationIds])
  return new Map(rows.map((r) => [r.id, { payerId: r.payerId, photo: r.photo }]))
}

export function payerPhotoOf(art: Map<string, PayerArt>, ids: (string | null | undefined)[]): string | null {
  const wanted = ids.filter((id): id is string => Boolean(id))
  if (!wanted.length) return null
  const found = wanted.map((id) => art.get(id))
  if (found.some((a) => !a)) return null
  const records = found as PayerArt[]
  if (records.some((a) => a.payerId !== records[0].payerId)) return null
  if (new Set(records.map((a) => a.photo)).size !== 1) return null
  return records[0].photo
}

async function playerCards(db: Db, actor: Actor): Promise<TodoCardX[]> {
  const cards: TodoCardX[] = []
  const mine = await db.query<{ id: string; status: string; playerName: string; self: boolean; title: string; coach: string; coachPhoto: string | null; startsAt: Date; timezone: string; moved: boolean; offerUntil: Date | null; movedFrom: Date | null; movedAt: Date | null; moveCourtAt: Date | null; moveTimeAt: Date | null; locationName: string | null
    offeringId: string; playerId: string | null; kind: OfferingKind; everyWeeks: number | null }>(
    `SELECT b.id, b.status, b.player_name AS "playerName", b.offering_id AS "offeringId", b.player_id AS "playerId", o.kind, o.repeat_every_weeks AS "everyWeeks", (p.user_id = $1 OR (b.player_id IS NULL AND b.booked_by_user_id = $1)) AS self, o.title, u.display_name AS coach, u.avatar_url AS "coachPhoto", b.moved_from AS "movedFrom",
       b.moved_at AS "movedAt", b.move_court_at AS "moveCourtAt", b.move_time_at AS "moveTimeAt",
       s.starts_at AS "startsAt", o.timezone, (b.moved_at IS NOT NULL AND b.move_answered_at IS NULL) AS moved, b.offer_expires_at AS "offerUntil",
       COALESCE(sc.name, c.name, o.location_name) AS "locationName"
     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id JOIN providers pr ON pr.id = b.provider_id JOIN users u ON u.id = pr.user_id
     LEFT JOIN players p ON p.id = b.player_id LEFT JOIN courts c ON c.id = o.court_id LEFT JOIN courts sc ON sc.id = s.court_id
     WHERE (b.booked_by_user_id = $1 OR p.guardian_user_id = $1) AND s.status = 'scheduled' AND s.starts_at > $2::timestamptz
       AND (b.status IN ('invited','offered') OR (b.status = 'confirmed' AND b.moved_at IS NOT NULL AND b.move_answered_at IS NULL))
     ORDER BY s.starts_at, b.created_at, b.player_name, b.id`, [actor.userId, businessNow()])
  const seriesKey = (b: (typeof mine)[number]) => `${b.offeringId}:${b.playerId}`
  const invitesBySeries = new Map<string, (typeof mine)[number][]>()
  for (const b of mine) if (b.status === 'invited' && b.playerId) invitesBySeries.set(seriesKey(b), [...(invitesBySeries.get(seriesKey(b)) ?? []), b])
  for (const b of mine) {
    const path = `/b/${b.id}`
    const series = b.status === 'invited' && b.playerId ? invitesBySeries.get(seriesKey(b))! : []
    if (series.length > 1) {
      if (series[0].id !== b.id) continue
      cards.push({ id: `invite_series:${b.offeringId}:${b.playerId}`, kind: 'invite_series', badge: true, path, person: person(b.coach, b.coachPhoto),
        r6: { title: TODO_THREAD_COPY.invited.replace('{coach}', first(b.coach)).replace('{who}', whoName(b.self, b.playerName)).replace('{title}', b.title), context: `${series.length} lessons · from ${formatDateTime(series[0].startsAt, b.timezone, { weekday: undefined, hour: undefined, minute: undefined })}` },
        text: seriesInviteText(series, first(b.coach), b.self ? T.you : first(b.playerName)),
        actions: [open('accept', T.accept, path), run('decline', T.decline, 'bookings.declineInvite', { bookingId: b.id, allInSeries: true }, 'secondary', { text: T.declineSeries.replace('{n}', String(series.length)), confirmLabel: T.decline })] })
    } else if (b.status === 'invited') {
      cards.push({ id: `invite:${b.id}`, kind: 'invite', badge: true, path, person: person(b.coach, b.coachPhoto),
        r6: { title: TODO_THREAD_COPY.invited.replace('{coach}', first(b.coach)).replace('{who}', whoName(b.self, b.playerName)).replace('{title}', b.title), context: when(b.startsAt, b.timezone) },
        text: T.invited.replace('{coach}', b.coach).replace('{who}', b.self ? T.you : first(b.playerName)).replace('{title}', b.title).replace('{when}', when(b.startsAt, b.timezone)),
        actions: [open('accept', T.accept, path), run('decline', T.decline, 'bookings.declineInvite', { bookingId: b.id }, 'secondary', { text: T.declineInvite, confirmLabel: T.decline })] })
    } else if (b.status === 'offered') {
      cards.push({ id: `offer:${b.id}`, kind: 'offer', badge: true, path, person: person(b.coach, b.coachPhoto),
        r6: { title: TODO_THREAD_COPY.offer.replace('{title}', b.title), context: `${when(b.startsAt, b.timezone)}${b.offerUntil ? ` · ${TODO_THREAD_COPY.confirmBy.replace('{time}', formatTime(b.offerUntil, b.timezone))}` : ''}` },
        text: T.offered.replace('{title}', b.title).replace('{when}', when(b.startsAt, b.timezone)).replace('{time}', b.offerUntil ? formatTime(b.offerUntil, b.timezone) : ''),
        actions: [open('confirm', T.confirm, path)] })
    } else if (b.moved) {
      const movedOneOnOne = b.kind === 'private' || b.kind === 'hitting'
      const movedKid = first(b.playerName || '')
      const movedWeekday = new Intl.DateTimeFormat('en-US', { timeZone: b.timezone, weekday: 'long' }).format(new Date(b.startsAt))
      const movedItem = movedOneOnOne
        ? (b.self ? 'your lesson' : `${movedKid}’s lesson`)
        : (b.self ? `your ${movedWeekday} group` : `${movedKid}’s ${movedWeekday} group`)
      const newDate = formatDateTime(b.startsAt, b.timezone, { hour: undefined, minute: undefined })
      const newTime = shortTime(b.startsAt, b.timezone)
      const oldTime = b.movedFrom ? shortTime(b.movedFrom, b.timezone).replace(/ (AM|PM)$/, (m) => (newTime.endsWith(m) ? '' : m)) : null
      const movedTo = oldTime ? `${oldTime} → ${newTime} ${newDate}` : `${newTime} ${newDate}`
      const movedWhose = b.self ? TODO_THREAD_COPY.your : T.kids.replace('{kid}', movedKid)
      // The card names exactly what the latest revision touched: time delta
      // and/or new court — never a stale dimension.
      const at = b.movedAt ? new Date(b.movedAt).getTime() : 0
      const courtTouched = !!(b.moveCourtAt && new Date(b.moveCourtAt).getTime() === at)
      const timeTouched = !!(b.moveTimeAt && new Date(b.moveTimeAt).getTime() === at)
      const place = b.locationName ?? 'a new court'
      const movedText = courtTouched && timeTouched && b.movedFrom
        ? `${T.moved.replace('{coach}', first(b.coach)).replace('{whose}', b.self ? T.my : b.playerName ? T.kids.replace('{kid}', first(b.playerName)) : T.theirs).replace('{item}', movedItem).replace('{when}', movedTo)} New court: ${place}.`
        : courtTouched
          ? T.movedCourt.replace('{coach}', first(b.coach)).replace('{item}', movedItem).replace('{court}', place)
          : T.moved.replace('{coach}', first(b.coach)).replace('{whose}', b.self ? T.my : b.playerName ? T.kids.replace('{kid}', first(b.playerName)) : T.theirs).replace('{item}', movedItem).replace('{when}', movedTo)
      cards.push({ id: `move:${b.id}`, kind: 'move_ok', badge: true, path, person: person(b.coach, b.coachPhoto),
        r6: { title: (movedOneOnOne ? TODO_THREAD_COPY.moved : TODO_THREAD_COPY.movedGroup).replace('{whose}', movedWhose), context: `${b.title} · ${courtTouched && timeTouched && b.movedFrom ? `${movedTo} · ${place}` : courtTouched ? place : movedTo}` },
        text: movedText,
        actions: [run('ok', T.ok, 'bookings.moveAnswer', { bookingId: b.id, answer: 'ok' }), open('cant', T.cantGo, path, 'secondary')] })
    }
  }
  const offeredSignups = await db.query<{ id: string; title: string; timezone: string; startsAt: Date | null; offerUntil: Date | null }>(
    `SELECT r.id, e.title, e.timezone, (SELECT min(d.starts_at) FROM event_days d WHERE d.event_id = e.id AND d.status = 'scheduled') AS "startsAt", r.offer_expires_at AS "offerUntil"
     FROM event_registrations r JOIN events e ON e.id = r.event_id LEFT JOIN players p ON p.id = r.player_id
     WHERE (r.booked_by_user_id = $1 OR p.guardian_user_id = $1) AND r.status = 'offered'`, [actor.userId])
  for (const r of offeredSignups) {
    cards.push({ id: `offer:${r.id}`, kind: 'offer', badge: true, path: `/r/${r.id}`, person: null,
      r6: { title: TODO_THREAD_COPY.offer.replace('{title}', r.title), context: `${r.startsAt ? when(r.startsAt, r.timezone) : ''}${r.offerUntil ? `${r.startsAt ? ' · ' : ''}${TODO_THREAD_COPY.confirmBy.replace('{time}', formatTime(r.offerUntil, r.timezone))}` : ''}` },
      text: T.offered.replace('{title}', r.title).replace('{when}', r.startsAt ? when(r.startsAt, r.timezone) : '').replace('{time}', r.offerUntil ? formatTime(r.offerUntil, r.timezone) : ''),
      actions: [open('confirm', T.confirm, `/r/${r.id}`)] })
  }
  const invitedSignups = await db.query<{ id: string; eventId: string; optionId: string; title: string; playerName: string; self: boolean; coach: string; coachPhoto: string | null }>(
    `SELECT r.id, r.event_id AS "eventId", r.option_id AS "optionId", e.title, r.player_name AS "playerName",
       (p.user_id = $1 OR (r.player_id IS NULL AND r.booked_by_user_id = $1)) AS self,
       u.display_name AS coach, u.avatar_url AS "coachPhoto"
     FROM event_registrations r JOIN events e ON e.id = r.event_id JOIN providers pr ON pr.id = r.provider_id JOIN users u ON u.id = pr.user_id
     LEFT JOIN players p ON p.id = r.player_id
     WHERE (r.booked_by_user_id = $1 OR p.guardian_user_id = $1) AND r.status = 'invited' AND e.status = 'published'
     ORDER BY r.created_at, r.player_name, r.id`, [actor.userId])
  for (const r of invitedSignups) {
    const path = `/events/${r.eventId}?option=${r.optionId}`
    const text = r.self ? `${r.coach} invited you to ${r.title}.` : `${r.coach} invited you to ${r.title} for ${first(r.playerName)}.`
    cards.push({ id: `event_invite:${r.id}`, kind: 'event_invite', badge: true, path, person: person(r.coach, r.coachPhoto),
      r6: { title: `${first(r.coach)} invited ${r.self ? 'you' : first(r.playerName)} to ${r.title}`, context: r.title },
      text, actions: [open('signup', 'Sign up', path)] })
  }
  const { toPay, solo, regMembers } = await toPayRead(db, actor.userId)
  const owed = (toPay?.items ?? []).filter((item) => !item.waiting && !item.atCourt)
  const generic = await genericTitles(db, owed.flatMap((i) => (i.bookingId ? [i.bookingId] : [])))
  const photos = await coachPhotos(db, owed.flatMap((i) => (i.bookingId ? [i.bookingId] : [])), owed.flatMap((i) => (i.registrationId ? [i.registrationId] : [])))
  const days = await payDays(db, owed.flatMap((i) => (i.bookingId ? [i.bookingId] : [])), new Map(owed.flatMap((i) => (i.registrationId ? [[i.registrationId, regMembers.get(i.registrationId) ?? [i.registrationId]] as [string, string[]]] : []))))
  for (const item of owed) {
    const cash = item.method === 'cash'
    const key = item.bookingId ?? item.registrationId ?? ''
    const coach = item.coachName.trim()
    const day = days.get(key)
    const base = item.feeKind ? (coach ? T.payFeeTo : T.payFee) : coach ? T.payTo : T.pay
    const what = payWhat(item, solo.get(key), generic.has(item.bookingId ?? ''))
    const head = fill(base, { coach, fee: item.feeKind === 'no_show' ? T.noShowFee : T.lateFee, amount: item.amountText, what: day ? fill(T.payOn, { what, date: day }) : what })
    cards.push({ id: `pay:${item.bookingId ?? item.registrationId}`, kind: 'pay', badge: true, path: item.link,
      r6: { title: TODO_THREAD_COPY.pay.replace('{what}', what), context: [coach ? first(coach) : null, `${item.amountText} due`, day, item.cardFailed ? T.cardFailed : null].filter(Boolean).join(' · ') },
      text: head, person: person(item.coachName, photos.get(item.bookingId ?? item.registrationId ?? '')),
      detail: [item.cardFailed ? T.cardFailed : null, item.note].filter(Boolean).join(' · ') || null,
      actions: [cash ? open('open', T.open, item.link) : open('pay', T.payAmount.replace('{amount}', item.amountText), item.link)] })
  }
  return cards
}

async function coachCards(db: Db, actor: Actor, providerId: string, at?: Date | null): Promise<TodoCardX[]> {
  const cards: TodoCardX[] = []
  const checks = await openClaimChecks(db, providerId)
  const claims = (await readClaims(db, providerId))?.rows ?? []
  const claimDays = await payDays(db, claims.flatMap((c) => c.bookingIds),
    new Map(claims.flatMap((c) => c.registrationIds).map((id) => [id, [id]] as [string, string[]])))
  const payerPhoto = await payerPhotos(db, providerId,
    [...checks.flatMap((c) => (c.bookingId ? [c.bookingId] : [])), ...claims.flatMap((c) => c.bookingIds)],
    [...checks.flatMap((c) => (c.registrationId ? [c.registrationId] : [])), ...claims.flatMap((c) => c.registrationIds)])
  for (const c of checks) {
    cards.push({ id: `check:${c.id}`, kind: 'claim_check', badge: true, path: '/money', text: c.text, person: person(c.payerName, payerPhotoOf(payerPhoto, [c.bookingId, c.registrationId])),
      r6: { title: TODO_THREAD_COPY.check.replace('{payer}', c.payerName || ''), context: c.text },
      actions: [run('yes', T.gotIt, 'money.claimAnswer', { checkId: c.id, got: true })] })
  }
  for (const c of claims) {
    const target = c.orderId ? { cmd: 'orders', input: { orderId: c.orderId } } : c.bookingId ? { cmd: 'bookings', input: { bookingId: c.bookingId } } : { cmd: 'events', input: { registrationId: c.registrationId } }
    const { groups } = await pendingGroups(db, actor, { bookingIds: c.bookingIds, registrationIds: c.registrationIds }, { early: true })
    const group = groups.find((g) => g.status.side === 'receive' && (c.orderId ? g.status.scope === 'order' && g.status.ref === c.orderId : g.status.ref === (c.bookingId ?? c.registrationId)))
    const remind = group?.actions.find((a) => a.key === 'remind')
    const reminded = !remind && (c.bookingIds.length || c.registrationIds.length)
      ? Boolean(await maybeOne(db, `SELECT 1 FROM payment_reminders r WHERE r.kind = 'manual' AND NOT r.skipped AND r.sent_at > now() - interval '1 day'
          AND (r.booking_id = ANY($1::text[]) OR r.registration_id = ANY($2::text[])) LIMIT 1`, [c.bookingIds, c.registrationIds]))
      : false
    const text = TODO_COPY.claimAsk.replace('{payer}', c.payerLabel).replace('{amount}', formatMoney(c.amountCents)).replace('{method}', PAY_METHOD_LABELS[c.sentMethod as 'venmo'] ?? c.sentMethod)
      .replace('{whose}', c.payerIsPlayer ? '' : `${first(c.playerName)}’s `).replace('{title}', c.title.split(' · ')[0])
    const lessonDate = claimDate(claimDays, c.bookingIds, c.registrationIds)
    const datedText = lessonDate ? text.replace(/\.$/, ` on ${lessonDate}.`) : text
    cards.push({ id: `claim:${c.orderId ?? c.bookingId ?? c.registrationId}`, kind: 'claim', badge: true, path: '/money', text: datedText,
      r6: { title: TODO_THREAD_COPY.claim.replace('{payer}', first(c.payerLabel)).replace('{amount}', formatMoney(c.amountCents)).replace('{method}', PAY_METHOD_LABELS[c.sentMethod as 'venmo'] ?? c.sentMethod), context: `${c.payerIsPlayer ? '' : `${first(c.playerName)}’s `}${c.title.split(' · ')[0]}${lessonDate ? ` · ${lessonDate}` : ''}`, pending: reminded ? TODO_THREAD_COPY.pendingReminder.replace('{name}', first(c.payerLabel)) : null }, person: person(c.payerLabel, payerPhotoOf(payerPhoto, [...c.bookingIds, ...c.registrationIds])),
      actions: [run('yes', T.gotIt, `${target.cmd}.markPaid`, { ...target.input, method: c.markPaidMethod }), ...(remind ? [run('remind', T.remind, 'money.remind', remind.input, 'secondary')] : [])] })
  }
  const futureWhere = at === undefined ? `s.starts_at > now()` : `s.starts_at > COALESCE($2::timestamptz, now())`
  const futureParams = at === undefined ? [providerId] : [providerId, at]
  const requests = await db.query<{ id: string; playerName: string; photoUrl: string | null; title: string; startsAt: Date; timezone: string; sessionId: string; messageableKind: boolean }>(
    `SELECT b.id, b.player_name AS "playerName", ${COACH_ADULT_PHOTO_SQL('pr.id', 'pl')} AS "photoUrl", o.title, s.starts_at AS "startsAt", o.timezone, s.id AS "sessionId",
       (pr.offers_hitting AND o.kind = 'hitting' AND o.status = 'active' AND b.price_cents > 0 AND s.price_cents > 0) AS "messageableKind"
     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id JOIN providers pr ON pr.id = b.provider_id LEFT JOIN players pl ON pl.id = b.player_id
     WHERE b.provider_id = $1 AND b.status = 'requested' AND s.status = 'scheduled' AND ${futureWhere} ORDER BY s.starts_at, b.created_at, b.id`, futureParams)
  for (const r of requests) {
    cards.push({ id: `request:${r.id}`, kind: 'join_request', badge: true, path: `/sessions/${r.sessionId}`, person: person(r.playerName, r.photoUrl),
      r6: { title: TODO_THREAD_COPY.request.replace('{name}', r.playerName).replace('{title}', r.title), context: when(r.startsAt, r.timezone) },
      text: T.request.replace('{name}', r.playerName).replace('{title}', r.title).replace('{when}', when(r.startsAt, r.timezone)),
      actions: [run('approve', T.letIn, 'bookings.approve', { bookingId: r.id }),
        run('decline', T.decline, 'bookings.decline', { bookingId: r.id }, 'secondary', { text: T.declineRequest.replace('{name}', first(r.playerName)), confirmLabel: T.decline }),
        ...(r.messageableKind ? [run('message', T.message, 'messages.start', { bookingId: r.id }, 'secondary')] : [])] })
  }
  const waiting = await db.query<{ id: string; playerName: string; photoUrl: string | null; contactName: string; payMethod: string | null; sessionId: string }>(
    `SELECT b.id, b.player_name AS "playerName", ${COACH_ADULT_PHOTO_SQL('b.provider_id', 'pl')} AS "photoUrl", u.display_name AS "contactName", b.pay_method AS "payMethod", s.id AS "sessionId"
     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN users u ON u.id = b.booked_by_user_id LEFT JOIN players pl ON pl.id = b.player_id
     WHERE b.provider_id = $1 AND b.status = 'waitlisted' AND s.status = 'scheduled' AND ${futureWhere} ORDER BY s.starts_at, b.waitlisted_at, b.created_at, b.id`, futureParams)
  for (const w of waiting) {
    const session = await getSession(db, w.sessionId)
    if (!session) continue
    const { admitConfirm } = admitTexts(w, session)
    cards.push({ id: `waiting:${w.id}`, kind: 'waiting', badge: true, path: `/sessions/${w.sessionId}`, person: person(w.playerName, w.photoUrl),
      r6: { title: TODO_THREAD_COPY.waiting.replace('{name}', w.playerName).replace('{title}', session.title), context: when(session.startsAt, session.timezone) },
      text: T.waiting.replace('{name}', w.playerName).replace('{title}', session.title).replace('{when}', when(session.startsAt, session.timezone)),
      actions: [run('admit', T.letIn, 'bookings.admit', { bookingId: w.id }, 'primary', admitConfirm ? { text: admitConfirm, confirmLabel: T.letIn } : null)] })
  }
  const endedWhere = at === undefined
    ? `s.ends_at < now() AND s.ends_at > now() - interval '7 days'`
    : `s.ends_at < COALESCE($2::timestamptz, now()) AND s.ends_at > COALESCE($2::timestamptz, now()) - interval '7 days'`
  const ended = await db.query<{ id: string; title: string; startsAt: Date; timezone: string }>(
    `SELECT s.id, o.title, s.starts_at AS "startsAt", o.timezone FROM sessions s JOIN offerings o ON o.id = s.offering_id
     WHERE s.provider_id = $1 AND s.status = 'scheduled' AND ${endedWhere}
       AND EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = s.id AND b.status = 'confirmed') ORDER BY s.starts_at, s.created_at, s.id`,
    at === undefined ? [providerId] : [providerId, at])
  for (const s of ended) {
    cards.push({ id: `attendance:${s.id}`, kind: 'attendance', badge: true, path: `/sessions/${s.id}`, person: null,
      r6: { title: TODO_THREAD_COPY.attendance.replace('{title}', s.title), context: when(s.startsAt, s.timezone) },
      text: T.attendance.replace('{title}', s.title),
      actions: [run('all', T.everyoneCame, 'attendance.everyoneCame', { sessionId: s.id }), open('mark', T.attendanceButton, `/sessions/${s.id}`, 'secondary')] })
  }
  return cards
}

export async function todoCards(db: Db, actor: Actor, at?: Date | null): Promise<TodoCardX[]> {
  return [...(actor.providerId ? await coachCards(db, actor, actor.providerId, at) : []), ...(await playerCards(db, actor))]
}

export async function todoList(db: Db, actor: Actor, at?: Date | null): Promise<{ badge: number; cards: TodoCard[] }> {
  const cards = (await todoCards(db, actor, at)).map(({ r6: _r6, ...card }) => card)
  return { badge: cards.length, cards }
}
