import { COACH_SETUP_COPY, PAY_METHOD_LABELS, nameList } from '@/lib/format'
import { PAY_METHODS, type PayMethod } from '@/lib/pay-methods'
import { appUrl } from '../../config'
import { maybeOne, type Db } from '../../db'
import { fail } from '../../errors'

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
  card: '/settings/payouts', venmo: '/settings/payments#venmo', zelle: '/settings/payments#zelle', cash: '/settings/payments#cash',
}

export async function coachSetup(db: Db, providerId: string): Promise<CoachSetup | null> {
  const row = await maybeOne<{ slug: string; dismissed: boolean; card: boolean; venmo: boolean; zelle: boolean; offerings: boolean; booked: boolean; cash: boolean }>(db,
    `SELECT pr.slug, pr.setup_dismissed_at IS NOT NULL AS dismissed, pr.charges_enabled AND pr.stripe_account_id IS NOT NULL AS card,
       pr.venmo_handle IS NOT NULL AS venmo, pr.zelle_qr IS NOT NULL AS zelle,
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
      actionLabel: COACH_SETUP_COPY.getPaidAction, href: '/settings/payments',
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
