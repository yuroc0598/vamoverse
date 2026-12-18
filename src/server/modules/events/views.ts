import { todayIn, formatTime } from '@/lib/time'
import { EVENT_COUNTS_COPY, formatMoney, type Skill, type Tier } from '@/lib/format'
import { DRAW_LINK_LABELS, optionDaysText, optionSeatsText, shortDate, OPTION_SEATS_COPY, ATTEND_COPY } from '@/lib/events-format'
import { SKILL_ORDER_SQL } from '../progress/progress'
import type { PayMethod } from '@/lib/pay-methods'
import { processingFeeSql } from '@/lib/fees'
import { payOptionsFor, type PayOption } from '../payments/payhow'
import { maybeOne, type Db } from '../../db'
import { businessNow } from '../../business-clock'
import { fail } from '../../errors'
import { ageOn, effectiveBirthDate, hasLevel, type Player, type PlayerView } from '../users/players'
import type { Actor } from '../users/accounts'
import {
  REG_OPEN_SQL, REG_SEAT_SQL, eventSpan, getEventRow, refundRuleLabel, type EventKind, type EventLevelLimit,
  type EventRow, type EventStatus, type HostRole,
} from './events'
import { regDaysSql } from './coverage'

export interface EventPermissions {
  canViewSignups: boolean; canEditEvent: boolean; canEditWaiver: boolean; canPublish: boolean; canCancel: boolean; canDelete: boolean
  canManageHosts: boolean; canManageMoney: boolean; canMove: boolean; canWithdraw: boolean; canAttendance: boolean
  canMessage: boolean; canExport: boolean; canRunDraw: boolean; canScore: boolean
}

export type HostAccess = { role: HostRole; status: 'invited' | 'accepted' | 'pending_host_approval' }

export async function hostAccess(db: Db, eventId: string, userId: string): Promise<HostAccess | null> {
  return maybeOne<HostAccess>(db,
    `SELECT role, status FROM event_hosts WHERE event_id = $1 AND user_id = $2 AND status IN ('invited','accepted','pending_host_approval')
     ORDER BY status = 'accepted' DESC, id LIMIT 1`, [eventId, userId])
}

export function permissionsFor(access: HostAccess | null, event: Pick<EventRow, 'kind' | 'status'>, hasSignups: boolean): EventPermissions {
  const none: EventPermissions = {
    canViewSignups: false, canEditEvent: false, canEditWaiver: false, canPublish: false, canCancel: false, canDelete: false, canManageHosts: false,
    canManageMoney: false, canMove: false, canWithdraw: false, canAttendance: false, canMessage: false, canExport: false, canRunDraw: false, canScore: false,
  }
  if (!access || access.status !== 'accepted') return none
  const live = event.status === 'draft' || event.status === 'published'
  const match = event.kind === 'match'
  const helper = { ...none, canViewSignups: true, canMove: live, canWithdraw: live && match, canAttendance: true, canMessage: true, canExport: true, canRunDraw: live && match, canScore: live && match }
  if (access.role !== 'creator') return helper
  return {
    ...helper, canEditEvent: live, canEditWaiver: live, canPublish: event.status === 'draft', canCancel: event.status === 'published',
    canDelete: event.status === 'draft' || (event.status !== 'completed' && !hasSignups), canManageHosts: live, canManageMoney: true,
  }
}

export interface EventHostView { hostId: string; userId: string | null; name: string; slug: string | null; role: HostRole; status: 'invited' | 'accepted' | 'declined' | 'removed' | 'pending_host_approval' }

function maskContact(email: string | null, phone: string | null): string {
  if (email) { const [name, domain] = email.split('@'); return `${name.slice(0, 1)}•••@${domain}` }
  return phone ? `${phone.slice(0, 2)} •••• ${phone.slice(-4)}` : 'Invited'
}

export async function listHosts(db: Db, eventId: string, opts: { acceptedOnly?: boolean } = {}): Promise<EventHostView[]> {
  const rows = await db.query<{ hostId: string; userId: string | null; userName: string | null; slug: string | null; role: HostRole; status: EventHostView['status']; email: string | null; phone: string | null }>(
    `SELECT h.id AS "hostId", h.user_id AS "userId", u.display_name AS "userName", pr.slug, h.role, h.status, h.invite_email AS email, h.invite_phone AS phone
     FROM event_hosts h LEFT JOIN users u ON u.id = h.user_id LEFT JOIN providers pr ON pr.user_id = h.user_id AND pr.listed
     WHERE h.event_id = $1 AND h.status IN ${opts.acceptedOnly ? `('accepted')` : `('invited','accepted','pending_host_approval')`}
     ORDER BY h.role = 'creator' DESC, h.invited_at, h.id`, [eventId])
  return rows.map((r) => (r.status === 'accepted' || r.status === 'pending_host_approval')
    ? { hostId: r.hostId, userId: r.userId, name: r.userName ?? maskContact(r.email, r.phone), slug: r.slug, role: r.role, status: r.status }
    : { hostId: r.hostId, userId: null, name: maskContact(r.email, r.phone), slug: null, role: r.role, status: r.status })
}

export const publicHosts = async (db: Db, eventId: string) => (await listHosts(db, eventId, { acceptedOnly: true })).map((h) => ({ name: h.name, slug: h.slug }))

export interface EventView {
  id: string; kind: EventKind; status: EventStatus; title: string; description: string | null; audience: 'adults' | 'juniors' | 'all'; timezone: string
  courtId: string | null; locationName: string | null; locationAddress: string | null; locationNote: string | null
  methods: PayMethod[]; capacity: number | null; ageMin: number | null; ageMax: number | null; level: EventLevelLimit | null
  signupDeadline: Date | null; refund: { fullRefundDaysBefore: number; lateRefundPct: number }; refundSummary: string
  listed: boolean; cancelReason: string | null; startDate: string | null; endDate: string | null
  pricing: { mode: 'options' | 'full' | 'per_day'; pricePerDayCents: number | null }; bring: string | null
}

function levelOf(e: Pick<EventRow, 'levelSystem' | 'levelMin' | 'levelMax' | 'levelTiers' | 'requireLinkedRating'>): EventLevelLimit | null {
  if (!e.levelSystem && !e.levelTiers?.length) return null
  return { system: e.levelSystem, min: e.levelMin, max: e.levelMax, tiers: e.levelTiers?.length ? e.levelTiers : null, requireLinkedRating: e.requireLinkedRating }
}

export async function toEventView(db: Db, e: EventRow): Promise<EventView> {
  const span = await eventSpan(db, e.id)
  return {
    id: e.id, kind: e.kind, status: e.status, title: e.title, description: e.description, audience: e.audience, timezone: e.timezone,
    courtId: e.courtId, locationName: e.locationName, locationAddress: e.locationAddress, locationNote: e.locationNote,
    methods: e.methods, capacity: e.capacity, ageMin: e.ageMin, ageMax: e.ageMax, level: levelOf(e), signupDeadline: e.signupDeadline,
    refund: { fullRefundDaysBefore: e.refundFullDaysBefore, lateRefundPct: e.lateRefundPct },
    refundSummary: !e.methods.length ? 'Free: cancel any time.' : refundRuleLabel(e.refundFullDaysBefore, e.lateRefundPct),
    listed: e.listed, cancelReason: e.cancelReason, startDate: span?.startDate ?? null, endDate: span?.endDate ?? null,
    pricing: { mode: e.pricingMode, pricePerDayCents: e.pricePerDayCents }, bring: e.bring,
  }
}

export interface EventDayView { id: string; date: string; startsAt: Date; endsAt: Date; status: 'scheduled' | 'cancelled'; cancelReason: string | null; seatsTaken: number; canCancel: boolean; skills: Skill[]; plan: string | null; planSkills: string[]; planNote: string | null }

const DAY_SEATS_SQL = `(SELECT count(*) FROM event_registrations r JOIN event_options o ON o.id = r.option_id
  WHERE o.event_id = d.event_id AND d.id = ANY(${regDaysSql('r', 'o')}) AND r.status IN ${REG_SEAT_SQL})::int`
const OPTION_SEATS_SQL = `(SELECT count(*) FROM event_registrations r WHERE r.option_id = o.id AND r.status IN ${REG_SEAT_SQL})::int`

export async function listDays(db: Db, eventId: string): Promise<EventDayView[]> {
  return db.query<EventDayView>(
    `SELECT d.id, d.date::text AS date, d.starts_at AS "startsAt", d.ends_at AS "endsAt", d.status, d.cancel_reason AS "cancelReason",
       (d.status = 'scheduled' AND d.starts_at > $2::timestamptz) AS "canCancel",
       ARRAY(SELECT skill FROM event_day_focus f WHERE f.event_day_id = d.id ORDER BY ${SKILL_ORDER_SQL}) AS skills,
       d.plan, d.plan_skills AS "planSkills", d.plan_note AS "planNote",
       ${DAY_SEATS_SQL} AS "seatsTaken"
     FROM event_days d WHERE d.event_id = $1 ORDER BY d.date, d.id`, [eventId, businessNow()])
}

type DivisionGender = 'boys' | 'girls' | 'men' | 'women' | 'mixed' | 'open'

export interface DivisionView {
  format: 'singles' | 'doubles'; gender: DivisionGender; ageMin: number | null; ageMax: number | null; level: EventLevelLimit | null
  entries: number
  unpaired: number
  drawStatus: 'none' | 'draft' | 'published'
  drawLinkLabel: string | null
}

export interface EventOptionView {
  id: string; label: string; priceCents: number; earlyPriceCents: number | null; earlyUntil: string | null; currentPriceCents: number; priceText: string
  capacity: number; groupCapacity: number | null; dayIds: string[]; seatsLeft: number; waitlistCount: number; full: boolean
  daysText: string; seatsText: string; summary: string; line: string; publicLine: string
  division: DivisionView | null
}

const currentPrice = (o: { priceCents: number; earlyPriceCents: number | null; earlyUntil: string | null }, timezone: string, now = new Date()) =>
  o.earlyPriceCents !== null && o.earlyUntil !== null && todayIn(timezone, now) <= o.earlyUntil ? o.earlyPriceCents : o.priceCents

type OptionPriceRow = { priceCents: number; earlyPriceCents: number | null; earlyUntil: string | null; capacity: number | null; dayIds: string[]; taken: number }
type OptionPriceDay = Pick<EventDayView, 'id' | 'status' | 'seatsTaken'>

const OPTION_PRICE_SQL = `o.price_cents AS "priceCents", o.early_price_cents AS "earlyPriceCents", o.early_until::text AS "earlyUntil",
  o.capacity, o.day_ids AS "dayIds", ${OPTION_SEATS_SQL} AS taken`

function optionTerms(o: OptionPriceRow, days: OptionPriceDay[], event: Pick<EventRow, 'capacity' | 'timezone'>, freedDayIds?: ReadonlySet<string>, now?: Date) {
  const eventCap = event.capacity ?? Number.MAX_SAFE_INTEGER
  const covered = days.filter((d) => o.dayIds.includes(d.id) && d.status === 'scheduled')
  const dayRoom = covered.length ? Math.min(...covered.map((d) => eventCap - d.seatsTaken + (freedDayIds?.has(d.id) ? 1 : 0))) : 0
  const optionRoom = o.capacity !== null ? o.capacity - o.taken : Number.MAX_SAFE_INTEGER
  const seatsLeft = Math.max(0, Math.min(dayRoom, optionRoom))
  const base = currentPrice(o, event.timezone, now)
  const cancelled = days.filter((d) => o.dayIds.includes(d.id) && d.status === 'cancelled').length
  const afterCancelled = (cents: number) => Math.max(0, cents - Math.round(cents / Math.max(1, o.dayIds.length)) * cancelled)
  return { seatsLeft, full: seatsLeft <= 0, currentPriceCents: afterCancelled(base), base, afterCancelled }
}

export async function listOptions(db: Db, event: Pick<EventRow, 'id' | 'capacity' | 'timezone'>, days?: EventDayView[], freedDayIds: ReadonlySet<string> = new Set(), now?: Date): Promise<EventOptionView[]> {
  const dayList = days ?? await listDays(db, event.id)
  const rows = await db.query<{ id: string; label: string; waiting: number } & OptionPriceRow & DivisionRow>(
    `SELECT o.id, o.label, ${OPTION_PRICE_SQL},
       (SELECT count(*) FROM event_registrations r WHERE r.option_id = o.id AND r.status = 'waitlisted')::int AS waiting,
       ${DIVISION_COLUMNS}
     FROM event_options o WHERE o.event_id = $1 ORDER BY o.position, o.id`, [event.id])
  return rows.map((o) => {
    const { seatsLeft, base, afterCancelled, currentPriceCents: current } = optionTerms(o, dayList, event, freedDayIds, now)
    const early = o.earlyPriceCents !== null && base === o.earlyPriceCents && base !== o.priceCents
    const priceText = current <= 0 ? 'Free' : early ? `${formatMoney(current)} early bird until ${shortDate(o.earlyUntil!)} (then ${formatMoney(afterCancelled(o.priceCents))})` : formatMoney(current)
    const daysText = optionDaysText(dayList.filter((d) => o.dayIds.includes(d.id) && d.status === 'scheduled').map((d) => d.date), o.label)
    const seatsText = optionSeatsText(seatsLeft, o.waiting)
    return {
      id: o.id, label: o.label, priceCents: o.priceCents, earlyPriceCents: o.earlyPriceCents, earlyUntil: o.earlyUntil,
      currentPriceCents: current, priceText, capacity: o.capacity ?? event.capacity ?? 0, groupCapacity: o.capacity, dayIds: o.dayIds,
      seatsLeft, waitlistCount: o.waiting, full: seatsLeft <= 0, daysText, seatsText,
      summary: [daysText, current <= 0 ? 'Free' : formatMoney(current), seatsText].filter(Boolean).join(' · '),
      line: [o.label, daysText, priceText, seatsText].filter(Boolean).join(' · '),
      publicLine: [o.label, daysText, priceText, seatsLeft <= 0 ? OPTION_SEATS_COPY.fullJoin : seatsText].filter(Boolean).join(' · '), division: toDivision(o),
    }
  })
}

interface DivisionRow {
  format: 'singles' | 'doubles' | null; gender: DivisionGender | null; divAgeMin: number | null; divAgeMax: number | null; divLevelSystem: EventRow['levelSystem']
  divLevelMin: number | null; divLevelMax: number | null; divLevelTiers: Tier[] | null; divRequireLinked: boolean; entries: number; unpaired: number; drawStatus: 'draft' | 'published' | null
}

const DIVISION_COLUMNS = `o.format, o.gender, o.age_min AS "divAgeMin", o.age_max AS "divAgeMax", o.level_system AS "divLevelSystem",
  o.level_min AS "divLevelMin", o.level_max AS "divLevelMax", o.level_tiers AS "divLevelTiers", o.require_linked_rating AS "divRequireLinked",
  (SELECT count(*) FROM event_registrations r WHERE r.option_id = o.id AND r.status = 'confirmed')::int AS entries,
  (SELECT count(*) FROM event_registrations r LEFT JOIN event_registrations p ON p.id = r.partner_registration_id AND p.status = 'confirmed'
    WHERE o.format = 'doubles' AND r.option_id = o.id AND r.status = 'confirmed' AND p.id IS NULL)::int AS unpaired,
  (SELECT d.status FROM event_draws d WHERE d.option_id = o.id) AS "drawStatus"`

export const drawLinkLabel = (status: DivisionView['drawStatus'], canRunDraw: boolean): string | null =>
  canRunDraw ? DRAW_LINK_LABELS[status] : status === 'published' ? DRAW_LINK_LABELS.published : null

function toDivision(o: DivisionRow): DivisionView | null {
  if (!o.format || !o.gender) return null
  return {
    format: o.format, gender: o.gender, ageMin: o.divAgeMin, ageMax: o.divAgeMax,
    level: levelOf({ levelSystem: o.divLevelSystem, levelMin: o.divLevelMin, levelMax: o.divLevelMax, levelTiers: o.divLevelTiers, requireLinkedRating: o.divRequireLinked }),
    entries: o.entries, unpaired: o.unpaired, drawStatus: o.drawStatus ?? 'none', drawLinkLabel: drawLinkLabel(o.drawStatus ?? 'none', false),
  }
}

type LimitSource = Pick<EventRow, 'audience' | 'ageMin' | 'ageMax' | 'levelSystem' | 'levelMin' | 'levelMax' | 'levelTiers' | 'requireLinkedRating'>
export type Limits = LimitSource & { gender: DivisionGender | null; drawMade: boolean; doubles: boolean }

export function limitsFor(e: LimitSource, option: { division: DivisionView | null }): Limits {
  const d = option.division
  if (!d) return { ...e, gender: null, drawMade: false, doubles: false }
  const narrow = (a: number | null, b: number | null, pick: (x: number, y: number) => number) => (a === null ? b : b === null ? a : pick(a, b))
  const level = d.level
  return {
    audience: e.audience, ageMin: narrow(e.ageMin, d.ageMin, Math.max), ageMax: narrow(e.ageMax, d.ageMax, Math.min),
    levelSystem: level ? level.system : e.levelSystem, levelMin: level ? level.min : e.levelMin, levelMax: level ? level.max : e.levelMax,
    levelTiers: level ? level.tiers : e.levelTiers, requireLinkedRating: level ? level.requireLinkedRating : e.requireLinkedRating,
    gender: d.gender, drawMade: d.drawStatus !== 'none', doubles: d.format === 'doubles',
  }
}

const GENDER_FITS: Record<DivisionGender, Player['gender'][] | null> = { boys: ['male'], men: ['male'], girls: ['female'], women: ['female'], mixed: null, open: null }

export async function currentWaiver(db: Db, eventId: string) {
  return maybeOne<{ id: string; version: number; body: string; createdAt: Date }>(db,
    `SELECT id, version, body, created_at AS "createdAt" FROM event_waivers WHERE event_id = $1 ORDER BY version DESC LIMIT 1`, [eventId])
}

export function signupState(e: Pick<EventRow, 'status' | 'signupDeadline'>, firstStartsAt: Date | null, now = businessNow().getTime()): { open: boolean; reason: 'not_published' | 'cancelled' | 'deadline_passed' | 'started' | null } {
  if (e.status === 'cancelled') return { open: false, reason: 'cancelled' }
  if (e.status !== 'published') return { open: false, reason: 'not_published' }
  if (!firstStartsAt || new Date(firstStartsAt).getTime() <= now) return { open: false, reason: 'started' }
  if (e.signupDeadline && new Date(e.signupDeadline).getTime() <= now) return { open: false, reason: 'deadline_passed' }
  return { open: true, reason: null }
}

export interface EventCard {
  id: string; kind: EventKind; status: EventStatus; title: string; hosts: { name: string; slug: string | null }[]; timezone: string
  startDate: string | null; endDate: string | null; firstStartsAt: Date | null; dayCount: number; locationName: string | null
  audience: 'adults' | 'juniors' | 'all'; ageMin: number | null; ageMax: number | null; levels: EventLevelLimit[]
  methods: PayMethod[]; priceFromCents: number; spotsLeft: number | null; full: boolean; waitlistOpen: boolean
  signupDeadline: Date | null; open: boolean
}

function priceFrom(options: { currentPriceCents: number; full: boolean }[]): number {
  const open = options.filter((o) => !o.full)
  const pool = open.length ? open : options
  return pool.length ? Math.min(...pool.map((o) => o.currentPriceCents)) : 0
}

export async function eventFromPrices(db: Db, events: Pick<EventRow, 'id' | 'capacity' | 'timezone'>[], now?: Date): Promise<Map<string, number>> {
  if (!events.length) return new Map()
  const ids = events.map((event) => event.id)
  const [days, options] = await Promise.all([
    db.query<OptionPriceDay & { eventId: string }>(
      `SELECT d.event_id AS "eventId", d.id, d.status, ${DAY_SEATS_SQL} AS "seatsTaken"
       FROM event_days d WHERE d.event_id = ANY($1::text[])`, [ids]),
    db.query<OptionPriceRow & { eventId: string }>(
      `SELECT o.event_id AS "eventId", ${OPTION_PRICE_SQL} FROM event_options o WHERE o.event_id = ANY($1::text[])`, [ids]),
  ])
  const byEvent = new Map(events.map((event) => [event.id, { event, days: [] as OptionPriceDay[], options: [] as OptionPriceRow[] }]))
  for (const day of days) byEvent.get(day.eventId)?.days.push(day)
  for (const option of options) byEvent.get(option.eventId)?.options.push(option)
  return new Map(Array.from(byEvent, ([id, group]) => [id, priceFrom(group.options.map((o) => optionTerms(o, group.days, group.event, undefined, now)))]))
}

export async function toEventCard(db: Db, e: EventRow, now?: Date): Promise<EventCard> {
  const [span, days] = [await eventSpan(db, e.id), await listDays(db, e.id)]
  const options = await listOptions(db, e, days, undefined, now)
  const state = signupState(e, span?.firstStartsAt ?? null, now?.getTime())
  const spotsLeft = options.length ? Math.max(...options.map((o) => o.seatsLeft)) : 0
  const level = levelOf(e)
  const divisionLevels = options.map((o) => o.division?.level).filter((l): l is EventLevelLimit => Boolean(l))
  const levels = e.kind === 'match' && divisionLevels.length ? divisionLevels : level ? [level] : []
  return {
    id: e.id, kind: e.kind, status: e.status, title: e.title, hosts: await publicHosts(db, e.id), timezone: e.timezone,
    startDate: span?.startDate ?? null, endDate: span?.endDate ?? null, firstStartsAt: span?.firstStartsAt ?? null, dayCount: span?.dayCount ?? 0,
    locationName: e.locationName, audience: e.audience, ageMin: e.ageMin, ageMax: e.ageMax, levels,
    methods: e.methods, priceFromCents: priceFrom(options),
    spotsLeft: e.kind === 'camp' ? spotsLeft : null, full: spotsLeft <= 0, waitlistOpen: state.open, signupDeadline: e.signupDeadline,
    open: state.open && spotsLeft > 0,
  }
}

export async function signupCount(db: Db, eventId: string): Promise<{ confirmed: number; held: number; waitlisted: number; owedCents: number; any: boolean }> {
  const row = await maybeOne<{ confirmed: number; held: number; waitlisted: number; owed: number; any: number }>(db,
    `SELECT count(*) FILTER (WHERE status = 'confirmed')::int AS confirmed, count(*) FILTER (WHERE status IN ('held','offered'))::int AS held,
       count(*) FILTER (WHERE status = 'waitlisted')::int AS waitlisted,
       COALESCE(sum(GREATEST(0, COALESCE(balance_due_cents, price_cents) - CASE WHEN sent_at IS NOT NULL THEN GREATEST(0, sent_cents - sent_back_cents) ELSE 0 END)) FILTER (WHERE status = 'confirmed' AND payment_status IN ('due','failed')), 0)::int AS owed,
       count(*) FILTER (WHERE status IN ${REG_OPEN_SQL} OR payment_status IN ('paid','paid_external'))::int AS any
     FROM event_registrations WHERE event_id = $1`, [eventId])
  return { confirmed: row?.confirmed ?? 0, held: row?.held ?? 0, waitlisted: row?.waitlisted ?? 0, owedCents: row?.owed ?? 0, any: (row?.any ?? 0) > 0 }
}

export interface EventDetail {
  event: EventView; days: EventDayView[]; options: EventOptionView[]; hosts: EventHostView[]
  waiver: { id: string; version: number; body: string; createdAt: Date } | null
  myRole: HostRole | 'invited' | 'pending_host_approval'; permissions: EventPermissions
  counts: { confirmed: number; held: number; waitlisted: number; owedCents: number; text: string }
  shareUrl: string; priceFromCents: number
}

export async function eventDetail(db: Db, eventId: string, access: HostAccess, appUrl: string): Promise<EventDetail> {
  const e = (await getEventRow(db, eventId))!
  const days = await listDays(db, eventId)
  const counts = await signupCount(db, eventId)
  const invited = access.status === 'invited'
  const permissions = permissionsFor(access, e, counts.any)
  const options = (await listOptions(db, e, days)).map((o) => (o.division ? { ...o, division: { ...o.division, drawLinkLabel: drawLinkLabel(o.division.drawStatus, permissions.canRunDraw) } } : o))
  return {
    event: await toEventView(db, e), days, options, hosts: await listHosts(db, eventId),
    waiver: invited ? null : await currentWaiver(db, eventId), myRole: access.status === 'pending_host_approval' ? 'pending_host_approval' : invited ? 'invited' : access.role,
    permissions,
    counts: { confirmed: counts.confirmed, held: counts.held, waitlisted: counts.waitlisted, owedCents: counts.owedCents,
      text: [EVENT_COUNTS_COPY.signedUp.replace('{n}', String(counts.confirmed)), counts.held ? EVENT_COUNTS_COPY.paying.replace('{n}', String(counts.held)) : null,
        counts.waitlisted ? EVENT_COUNTS_COPY.waiting.replace('{n}', String(counts.waitlisted)) : null, counts.owedCents ? EVENT_COUNTS_COPY.notPaid.replace('{amount}', formatMoney(counts.owedCents)) : null].filter(Boolean).join(' · ') },
    shareUrl: `${appUrl}/e/${eventId}`,
    priceFromCents: priceFrom(options),
  }
}

export type IneligibleReason =
  | 'sign_in_required' | 'phone_not_verified' | 'not_published' | 'deadline_passed' | 'started' | 'cancelled' | 'full' | 'already_registered'
  | 'audience_adults' | 'audience_juniors' | 'too_young' | 'too_old' | 'level_below' | 'level_above' | 'rating_or_tier_missing'
  | 'rating_required' | 'tier_required' | 'tier_not_allowed' | 'rating_not_linked' | 'gender' | 'consent_missing' | 'host' | 'draw_made'

export interface Eligibility { eligible: boolean; waitlist: boolean; reason: IneligibleReason | null; message: string | null }

export const INELIGIBLE_MESSAGES: Record<IneligibleReason, string> = {
  sign_in_required: 'Sign in to sign up. It takes a minute with your mobile number.',
  phone_not_verified: 'Verify your mobile number to sign up.',
  not_published: 'Sign-ups aren’t open yet.',
  deadline_passed: 'Sign-ups have closed.',
  started: 'This has already started.',
  cancelled: 'This was cancelled.',
  full: 'This is full and the waitlist is closed.',
  already_registered: 'Already signed up.',
  audience_adults: 'This is for adults.',
  audience_juniors: 'This is for juniors.',
  too_young: 'Below the minimum age.',
  too_old: 'Above the maximum age.',
  level_below: 'Below the level range.',
  level_above: 'Above the level range.',
  rating_or_tier_missing: 'Add a rating or level to this player’s profile first.',
  rating_required: 'This needs a rating in the listed range.',
  tier_required: 'This is for players at the listed levels.',
  tier_not_allowed: 'This level isn’t one of the listed levels.',
  rating_not_linked: 'This needs a UTR rating with a linked UTR profile.',
  gender: 'This division is for another gender.',
  draw_made: 'The draw is made, so entries are closed.',
  consent_missing: 'Guardian consent is missing for this junior.',
  host: 'You’re hosting this.',
}

const LEVEL_FIELD = { utr: null, ntrp: 'ntrp', wtn: 'wtn' } as const

export function eligibilityFor(e: LimitSource & Partial<Pick<Limits, 'gender' | 'drawMade' | 'doubles'>>,
  player: Player, opts: { ageOnDate: string | null; seatsLeft: number; open: boolean; alreadyRegistered: boolean; what?: 'camp' | 'division' }): Eligibility {
  const no = (reason: IneligibleReason): Eligibility => ({ eligible: false, waitlist: false, reason, message: INELIGIBLE_MESSAGES[reason] })
  if (opts.alreadyRegistered) return no('already_registered')
  const junior = player.guardianUserId !== null
  if (junior && e.audience === 'adults') return no('audience_adults')
  if (!junior && e.audience === 'juniors') return no('audience_juniors')
  const genders = e.gender ? GENDER_FITS[e.gender] : null
  if (genders && !genders.includes(player.gender)) return no('gender')
  if (!hasLevel(player) && (e.levelSystem || e.levelTiers?.length)) return no('rating_or_tier_missing')
  if ((e.ageMin !== null || e.ageMax !== null) && opts.ageOnDate) {
    const born = effectiveBirthDate(player)
    if (!born) return no(e.ageMin !== null ? 'too_young' : 'too_old')
    const age = ageOn(born, opts.ageOnDate)
    const range = e.ageMin !== null && e.ageMax !== null ? `${e.ageMin}–${e.ageMax}` : e.ageMin !== null ? ATTEND_COPY.andUp.replace('{min}', String(e.ageMin)) : ATTEND_COPY.andUnder.replace('{max}', String(e.ageMax))
    const ageText = ATTEND_COPY.age.replace('{name}', player.displayName.trim().split(/\s+/)[0] || player.displayName).replace('{age}', String(age)).replace('{what}', opts.what ?? 'camp').replace('{range}', range)
    if (e.ageMin !== null && age < e.ageMin) return { ...no('too_young'), message: ageText }
    if (e.ageMax !== null && age > e.ageMax) return { ...no('too_old'), message: ageText }
  }
  const tiers = e.levelTiers?.length ? e.levelTiers : null
  if (e.levelSystem || tiers) {
    const utr = e.doubles ? player.utrDoubles ?? player.utrSingles : player.utrSingles ?? player.utrDoubles
    const rating = e.levelSystem === 'utr' ? utr : e.levelSystem ? player[LEVEL_FIELD[e.levelSystem]!] : null
    if (e.levelSystem && rating !== null && rating !== undefined) {
      if (e.levelMin !== null && rating < e.levelMin) return no('level_below')
      if (e.levelMax !== null && rating > e.levelMax) return no('level_above')
      if (e.requireLinkedRating && e.levelSystem === 'utr' && !player.utrProfileId) return no('rating_not_linked')
    } else if (tiers) {
      if (!player.tier) return no('tier_required')
      if (!tiers.includes(player.tier as Tier)) return no(e.levelSystem ? 'rating_required' : 'tier_not_allowed')
    } else {
      return no('rating_required')
    }
  }
  if (e.drawMade) return no('draw_made')
  if (!opts.open) return { eligible: false, waitlist: false, reason: null, message: null }
  if (opts.seatsLeft <= 0) return { eligible: true, waitlist: true, reason: null, message: 'Full: you’ll join the waitlist.' }
  return { eligible: true, waitlist: false, reason: null, message: null }
}

export interface RegistrationView {
  id: string; eventId: string; optionId: string; optionLabel: string; playerId: string | null; playerName: string
  status: 'held' | 'confirmed' | 'waitlisted' | 'offered' | 'cancelled' | 'expired' | 'declined' | 'withdrawn' | 'invited'
  payMethod: PayMethod | null; priceCents: number; processingFeeCents: number; paymentStatus: string; holdExpiresAt: Date | null; offerExpiresAt: Date | null
  waitlistedAt: Date | null; waiverVersion: number | null; photoConsent: boolean; createdAt: Date
}

export const REGISTRATION_COLUMNS = `r.id, r.event_id AS "eventId", r.option_id AS "optionId", o.label AS "optionLabel", r.player_id AS "playerId",
  r.player_name AS "playerName", r.status, r.pay_method AS "payMethod", r.price_cents AS "priceCents",
  CASE WHEN r.pay_method = 'card' THEN COALESCE(r.fee_share_cents, ${processingFeeSql('r.price_cents')}) ELSE 0 END AS "processingFeeCents", r.payment_status AS "paymentStatus",
  r.hold_expires_at AS "holdExpiresAt", r.offer_expires_at AS "offerExpiresAt", r.waitlisted_at AS "waitlistedAt",
  w.version AS "waiverVersion", r.photo_consent AS "photoConsent", r.created_at AS "createdAt"`
export const REGISTRATION_FROM = `FROM event_registrations r JOIN event_options o ON o.id = r.option_id LEFT JOIN event_waivers w ON w.id = r.waiver_id`

export interface EventPublic {
  event: EventView; hosts: { name: string; slug: string | null }[]; days: EventDayView[]; options: (EventOptionView & { payOptions: PayOption[] })[]
  waiver: { id: string; version: number; body: string } | null; open: boolean; closedReason: string | null; waitlistOpen: boolean
  viewer: { signedIn: boolean; phoneVerified: boolean; isHost: boolean; eligible: boolean; reason: IneligibleReason | null; message: string | null }
  family: (PlayerView & { lastPhotoConsent: boolean | null; attend: 'pick' | 'signed_up' | 'hidden'; state: 'pick' | 'signed_up' | 'held' | 'not_eligible'; attendText: string | null; path: string | null; options: ({ optionId: string } & Eligibility)[] })[]
  myRegistrations: RegistrationView[]
}

const CLOSED_MESSAGES: Record<string, string> = {
  not_published: 'Sign-ups aren’t open yet.', cancelled: 'This was cancelled.', deadline_passed: 'Sign-ups have closed.', started: 'This has already started.',
}

export async function eventPublic(db: Db, eventId: string, actor: Actor | null, listFamily: (db: Db, a: Actor) => Promise<PlayerView[]>): Promise<EventPublic> {
  const e = await getEventRow(db, eventId)
  const access = actor ? await hostAccess(db, eventId, actor.userId) : null
  if (!e || (e.status === 'draft' && access?.status !== 'accepted')) throw fail.notFound('Event')
  const days = await listDays(db, eventId)
  const options = await listOptions(db, e, days)
  const span = await eventSpan(db, eventId)
  const state = signupState(e, span?.firstStartsAt ?? null)
  const waiver = await currentWaiver(db, eventId)
  const isHost = access?.status === 'accepted'
  let family: EventPublic['family'] = []
  let myRegistrations: RegistrationView[] = []
  if (actor) {
    const players = await listFamily(db, actor)
    myRegistrations = await db.query<RegistrationView>(
      `SELECT ${REGISTRATION_COLUMNS} ${REGISTRATION_FROM} LEFT JOIN players p ON p.id = r.player_id
       WHERE r.event_id = $1 AND (r.booked_by_user_id = $2 OR p.user_id = $2 OR p.guardian_user_id = $2) ORDER BY r.created_at, r.id`, [eventId, actor.userId])
    const open = new Set(myRegistrations.filter((r) => ['held', 'confirmed', 'waitlisted', 'offered'].includes(r.status)).map((r) => `${r.optionId}:${r.playerId}`))
    const ageDate = e.kind === 'match' && span ? `${span.startDate.slice(0, 4)}-12-31` : span?.startDate ?? null
    family = []
    const what = e.kind === 'match' ? 'division' as const : 'camp' as const
    for (const p of players) {
      const choices = options.map((o) => ({ optionId: o.id, ...eligibilityFor(limitsFor(e, o), p, { ageOnDate: ageDate, seatsLeft: o.seatsLeft, open: state.open, alreadyRegistered: open.has(`${o.id}:${p.id}`), what }) }))
      if (choices.length && choices.every((c) => c.reason === 'audience_adults' || c.reason === 'audience_juniors')) continue
      const last = await maybeOne<{ consent: boolean }>(db, `SELECT photo_consent AS consent FROM event_registrations WHERE player_id = $1 ORDER BY created_at DESC LIMIT 1`, [p.id])
      const held = myRegistrations.find((r) => r.playerId === p.id && r.status === 'held')
      const live = myRegistrations.find((r) => r.playerId === p.id && ['confirmed', 'offered'].includes(r.status))
      const blocked = choices.find((c) => !c.eligible && c.message)
      const row = held
        ? { attend: 'signed_up' as const, state: 'held' as const, attendText: held.holdExpiresAt ? ATTEND_COPY.held.replace('{time}', formatTime(held.holdExpiresAt, e.timezone).replace(/\u202f/g, ' ')) : ATTEND_COPY.signedUp, path: `/r/${held.id}` }
        : live ? { attend: 'signed_up' as const, state: 'signed_up' as const, attendText: ATTEND_COPY.signedUp, path: `/r/${live.id}` }
          : choices.some((c) => c.eligible) ? { attend: 'pick' as const, state: 'pick' as const, attendText: null, path: null }
            : { attend: 'hidden' as const, state: 'not_eligible' as const, attendText: blocked?.message ?? null, path: null }
      family.push({ ...p, lastPhotoConsent: last?.consent ?? null, ...row, options: choices })
    }
  }
  const viewer = (() => {
    const base = { signedIn: Boolean(actor), phoneVerified: Boolean(actor?.phoneVerified), isHost }
    if (!actor) return { ...base, eligible: false, reason: 'sign_in_required' as const, message: INELIGIBLE_MESSAGES.sign_in_required }
    if (!actor.phoneVerified) return { ...base, eligible: false, reason: 'phone_not_verified' as const, message: INELIGIBLE_MESSAGES.phone_not_verified }
    if (!state.open && state.reason) return { ...base, eligible: false, reason: state.reason, message: INELIGIBLE_MESSAGES[state.reason] }
    const all = family.flatMap((f) => f.options)
    if (all.some((o) => o.eligible)) return { ...base, eligible: true, reason: null, message: null }
    const first = all.find((o) => o.reason)
    return { ...base, eligible: false, reason: first?.reason ?? null, message: first?.message ?? null }
  })()
  return {
    event: await toEventView(db, e), hosts: await publicHosts(db, eventId), days,
    options: options.map((o) => ({ ...o, payOptions: payOptionsFor({ priceCents: o.currentPriceCents, methods: e.methods, takesCards: e.takesCards }) })),
    waiver: waiver ? { id: waiver.id, version: waiver.version, body: waiver.body } : null,
    open: state.open && options.some((o) => !o.full), closedReason: state.reason ? CLOSED_MESSAGES[state.reason] : options.every((o) => o.full) ? 'Full: join the waitlist.' : null,
    waitlistOpen: state.open, viewer, family, myRegistrations,
  }
}

