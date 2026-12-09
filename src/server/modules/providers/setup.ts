import { COACH_SETUP_COPY, PAY_METHOD_LABELS, nameList } from '@/lib/format'
import { PAY_METHODS, type PayMethod } from '@/lib/pay-methods'
import { appUrl } from '../../config'
import { maybeOne, type Db } from '../../db'
import { fail } from '../../errors'

type StepKey = 'offer' | 'hours' | 'pay' | 'cancel' | 'page'

interface SetupStep { key: StepKey; title: string; text: string; done: boolean; required: boolean; path: string }

export interface SetupFlow {
  title: string
  steps: SetupStep[]
  openTimes: boolean
  canTakeBookings: boolean
  missing: StepKey[]
  share: { url: string; text: string; label: string }
}

const CAN_TAKE_BOOKINGS_SQL = (pr: string) => `((${pr}.pay_setup_at IS NOT NULL
  AND (${pr}.venmo_handle IS NOT NULL OR ${pr}.zelle_contact IS NOT NULL OR ${pr}.zelle_qr IS NOT NULL OR ${pr}.takes_cash))
  OR (${pr}.charges_enabled AND ${pr}.stripe_account_id IS NOT NULL))`

const OFFER_SQL = (pr: string) => `((${pr}.offers_coaching OR ${pr}.offers_hitting)
  AND (NOT ${pr}.offers_coaching OR (${pr}.rate_private_cents IS NOT NULL AND ${pr}.private_minutes IS NOT NULL))
  AND (NOT ${pr}.offers_hitting OR (${pr}.rate_hitting_cents IS NOT NULL AND ${pr}.hitting_minutes IS NOT NULL)))`

const HOURS_SQL = (pr: string) => `EXISTS (SELECT 1 FROM provider_hours ph WHERE ph.provider_id = ${pr}.id)`

const OPEN_TIMES_SQL = (pr: string) => `(${OFFER_SQL(pr)} AND ${HOURS_SQL(pr)} AND ${CAN_TAKE_BOOKINGS_SQL(pr)})`

export const BOOKABLE_LISTED_SQL = (pr: string) => `(${pr}.listed AND ${CAN_TAKE_BOOKINGS_SQL(pr)})`

export const LISTED_SESSION_SQL = (pr: string, s: string) => `(${pr}.listed AND (${CAN_TAKE_BOOKINGS_SQL(pr)} OR ${s}.price_cents = 0))`

export const FIND_PROVIDER_SQL = (pr: string, now = 'now()') => `(${BOOKABLE_LISTED_SQL(pr)} AND (${OPEN_TIMES_SQL(pr)}
  OR EXISTS (SELECT 1 FROM sessions fs JOIN offerings fo ON fo.id = fs.offering_id WHERE fo.provider_id = ${pr}.id AND fo.status = 'active' AND fo.visibility = 'public' AND fs.status = 'scheduled' AND fs.starts_at > ${now})
  OR EXISTS (SELECT 1 FROM events fe WHERE fe.creator_provider_id = ${pr}.id AND fe.status = 'published' AND EXISTS (SELECT 1 FROM event_days fd WHERE fd.event_id = fe.id AND fd.ends_at > ${now}))))`

export async function setupFlow(db: Db, providerId: string): Promise<SetupFlow> {
  const row = await maybeOne<{ slug: string; coaching: boolean; offer: boolean; hours: boolean; pay: boolean; page: boolean; cancelHours: number }>(db,
    `SELECT pr.slug, pr.offers_coaching AS coaching, ${OFFER_SQL('pr')} AS offer, ${HOURS_SQL('pr')} AS hours, ${CAN_TAKE_BOOKINGS_SQL('pr')} AS pay,
       (pr.bio IS NOT NULL OR u.avatar_url IS NOT NULL OR EXISTS (SELECT 1 FROM provider_certifications c WHERE c.provider_id = pr.id)) AS page,
       pr.cancel_window_hours AS "cancelHours"
     FROM providers pr JOIN users u ON u.id = pr.user_id WHERE pr.id = $1`, [providerId])
  if (!row) throw fail.notFound('Coach')
  const C = COACH_SETUP_COPY
  const steps: SetupStep[] = [
    { key: 'offer', title: C.offerTitle, text: row.coaching ? C.offerText : C.offerHittingText, done: row.offer, required: true, path: '/me/prices' },
    { key: 'hours', title: C.hoursTitle, text: C.hoursText, done: row.hours, required: true, path: '/me/hours' },
    { key: 'pay', title: C.payTitle, text: C.payText, done: row.pay, required: true, path: '/money#how' },
    { key: 'cancel', title: C.cancelTitle, text: C.cancelText.replace('{hours}', String(row.cancelHours)), done: true, required: false, path: '/me/cancel-rules' },
    { key: 'page', title: C.pageTitle, text: C.pageText, done: row.page, required: false, path: '/me/public-page' },
  ]
  const url = `${appUrl()}/p/${row.slug}`
  return {
    title: C.flowTitle, steps,
    openTimes: row.offer && row.hours && row.pay,
    canTakeBookings: row.pay,
    missing: steps.filter((s) => s.required && !s.done).map((s) => s.key),
    share: { url, text: C.shareMessage.replace('{url}', url), label: C.shareLabel },
  }
}

async function canTakeBookings(db: Db, providerId: string): Promise<boolean> {
  return Boolean(await maybeOne(db, `SELECT 1 FROM providers pr WHERE pr.id = $1 AND ${CAN_TAKE_BOOKINGS_SQL('pr')}`, [providerId]))
}

export async function requireCanTakeBookings(db: Db, providerId: string, priceCents = 1): Promise<void> {
  if (priceCents <= 0 || (await canTakeBookings(db, providerId))) return
  const name = (await maybeOne<{ name: string }>(db, `SELECT u.display_name AS name FROM providers pr JOIN users u ON u.id = pr.user_id WHERE pr.id = $1`, [providerId]))?.name ?? ''
  throw fail.conflict(COACH_SETUP_COPY.notReady.replace('{coach}', name.trim().split(/\s+/)[0] || name), { reason: 'coach_not_ready' })
}

interface SetupItem {
  key: 'getPaid' | 'firstLesson' | 'share'
  title: string
  text: string
  done: boolean
  actionLabel: string
  href: string
  options?: { label: string; href: string }[]
}

export interface CoachSetup { title: string; items: SetupItem[]; share: { url: string; text: string; label: string } }

const METHOD_HREF: Record<PayMethod, string> = {
  card: '/money#card', venmo: '/money#venmo', zelle: '/money#zelle', cash: '/money#cash',
}

export async function coachSetup(db: Db, providerId: string): Promise<CoachSetup | null> {
  const row = await maybeOne<{ slug: string; dismissed: boolean; card: boolean; venmo: boolean; zelle: boolean; offerings: boolean; booked: boolean; cash: boolean }>(db,
    `SELECT pr.slug, pr.setup_dismissed_at IS NOT NULL AS dismissed, pr.charges_enabled AND pr.stripe_account_id IS NOT NULL AS card,
       pr.venmo_handle IS NOT NULL AS venmo, (pr.zelle_qr IS NOT NULL OR pr.zelle_contact IS NOT NULL) AS zelle,
       EXISTS (SELECT 1 FROM offerings o WHERE o.provider_id = pr.id) AS offerings,
       EXISTS (SELECT 1 FROM offerings o WHERE o.provider_id = pr.id AND 'cash' = ANY(o.pay_methods)) AS cash,
       EXISTS (SELECT 1 FROM bookings b WHERE b.provider_id = pr.id AND b.status NOT IN ('invited','declined')) AS booked
     FROM providers pr WHERE pr.id = $1`, [providerId])
  if (!row) throw fail.notFound('Coach')
  if (row.dismissed || row.booked) return null
  const takes = PAY_METHODS.filter((m) => row[m])
  const url = `${appUrl()}/p/${row.slug}`
  const items: SetupItem[] = [
    {
      key: 'getPaid', title: COACH_SETUP_COPY.getPaidTitle, done: takes.length > 0,
      text: takes.length ? COACH_SETUP_COPY.getPaidDone.replace('{methods}', nameList(takes.map((m) => PAY_METHOD_LABELS[m]))) : COACH_SETUP_COPY.getPaidText,
      actionLabel: COACH_SETUP_COPY.getPaidAction, href: '/money#how',
      options: PAY_METHODS.map((m) => ({ label: PAY_METHOD_LABELS[m], href: METHOD_HREF[m] })),
    },
    {
      key: 'firstLesson', title: COACH_SETUP_COPY.firstLessonTitle, done: row.offerings,
      text: row.offerings ? COACH_SETUP_COPY.firstLessonDone : COACH_SETUP_COPY.firstLessonText,
      actionLabel: COACH_SETUP_COPY.firstLessonAction, href: '/offerings/new',
    },
    { key: 'share', title: COACH_SETUP_COPY.shareTitle, text: COACH_SETUP_COPY.shareText, done: false, actionLabel: COACH_SETUP_COPY.shareAction, href: url },
  ]
  return { title: COACH_SETUP_COPY.title, items, share: { url, text: COACH_SETUP_COPY.shareMessage.replace('{url}', url), label: COACH_SETUP_COPY.shareLabel } }
}

export async function dismissCoachSetup(db: Db, providerId: string): Promise<void> {
  await db.query(`UPDATE providers SET setup_dismissed_at = COALESCE(setup_dismissed_at, now()) WHERE id = $1`, [providerId])
}
