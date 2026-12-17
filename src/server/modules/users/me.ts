import { formatMoney, ME_COPY as M, ratingValueText, TIER_LABELS, type Tier } from '@/lib/format'
import { appUrl } from '../../config'
import { maybeOne, type Db } from '../../db'
import { moneySummary } from '../payments/account'
import { getPayHow } from '../payments/payhow'
import { familyToPay } from '../payments/to-pay'
import type { Actor } from './accounts'
import { BOOKED_SQL } from '../clients/clients'

interface Row { key: string; title: string; detail: string | null; path: string | null; action: 'share' | 'signOut' | null; share?: { url: string; text: string }; photoUrl?: string | null }
interface Group { key: 'you' | 'family' | 'money' | 'coaching' | 'settings'; title: string; rows: Row[] }

type Level = { utrSingles: number | null; utrDoubles: number | null; ntrp: number | null; wtn: number | null; tier: Tier | null }

function levelText(p: Level | null): string | null {
  if (!p) return null
  const parts = [p.utrSingles != null ? `UTR ${p.utrSingles}` : null, p.ntrp != null ? `NTRP ${ratingValueText('ntrp', p.ntrp)}` : null, p.wtn != null ? `WTN ${p.wtn}` : null].filter(Boolean)
  return parts.length ? parts.join(' · ') : p.tier ? TIER_LABELS[p.tier] : null
}

function feeLabel(pct: number | null): string | null {
  if (pct == null) return null
  if (pct === 100) return 'Full'
  if (pct === 50) return 'Half'
  if (pct === 0) return 'Nothing'
  return `${pct}%`
}

function cancelDetail(windowHours: number | null, feePct: number | null): string | null {
  if (windowHours == null) return null
  const fee = feeLabel(feePct)
  return fee == null ? `Free up to ${windowHours} hours before` : `Free up to ${windowHours} hours before · ${fee} late fee`
}

const row = (key: string, title: string, path: string | null, detail: string | null = null, action: Row['action'] = null): Row => ({ key, title, detail, path, action })

const LEVEL_COLUMNS = `utr_singles::float AS "utrSingles", utr_doubles::float AS "utrDoubles", ntrp::float AS ntrp, wtn::float AS wtn, tier`

export async function mePage(db: Db, actor: Actor): Promise<{ groups: Group[] }> {
  const me = await maybeOne<Level & { name: string }>(db, `SELECT display_name AS name, ${LEVEL_COLUMNS} FROM players WHERE id = $1`, [actor.playerId])
  const provider = actor.providerId
    ? await maybeOne<{ slug: string; coaching: boolean; hitting: boolean; students: number; gapMinutes: number | null; cancelWindowHours: number | null; lateCancelFeePct: number | null }>(db,
      `SELECT pr.slug, pr.offers_coaching AS coaching, pr.offers_hitting AS hitting, pr.gap_minutes AS "gapMinutes",
         pr.cancel_window_hours AS "cancelWindowHours", pr.late_cancel_fee_pct AS "lateCancelFeePct",
         (SELECT count(*)::int FROM clients c WHERE c.provider_id = pr.id AND ${BOOKED_SQL('c.provider_id', 'c.player_id')}) AS students
       FROM providers pr WHERE pr.id = $1`, [actor.providerId])
    : null
  const kids = await db.query<Level & { id: string; name: string; photoUrl: string | null }>(`SELECT id, display_name AS name, avatar_url AS "photoUrl", ${LEVEL_COLUMNS} FROM players WHERE guardian_user_id = $1 AND removed_at IS NULL ORDER BY display_name, id`, [actor.userId])
  const toPay = await familyToPay(db, actor.userId)
  const earned = actor.providerId ? await moneySummary(db, actor.providerId) : null

  const you: Row[] = [row('profile', actor.displayName || me?.name || '', '/settings/account#profile', levelText(me) ?? M.addRating)]
  if (provider) {
    const url = `${appUrl()}/p/${provider.slug}`
    you.push(row('publicPage', M.publicPage, '/me/public'), { ...row('share', M.share, null, null, 'share'), share: { url, text: M.shareText.replace('{url}', url) } })
  }

  const family: Row[] = [...kids.map((k) => ({ ...row(`kid:${k.id}`, k.name, `/settings/family#${k.id}`, levelText(k) ?? M.addKidRating.replace('{name}', k.name.trim().split(/\s+/)[0])), photoUrl: k.photoUrl })), row('addChild', M.addChild, '/settings/family#add')]

  const canGetPaid = actor.providerId ? (await getPayHow(db, actor.providerId)).methodChoices.some((m) => m.allowed && m.value !== 'cash') : true
  // Build 81 (ruling): Me → Sessions shows once for every onboarded adult,
  // regardless of bookings. The predicate reads only the loaded actor — no
  // booker gate, no provider-table reads.
  const showSessions = actor.adultConfirmed || Boolean(provider)
  const earnedLine = earned ? (canGetPaid ? M.earned.replace('{amount}', formatMoney(earned.collectedCents)) : M.setUpPay) : null
  const moneyLine = [toPay && toPay.totalCents > 0 ? M.toPay.replace('{amount}', formatMoney(toPay.totalCents)) : null, earnedLine].filter(Boolean).join(' · ')
  const money: Row[] = [row('money', M.money, '/money', moneyLine || M.nothingToPay)]

  const coaching: Row[] = provider
    ? [
      ...(showSessions ? [row('sessions', M.sessions, '/sessions')] : []),
      row('students', (provider.coaching ? M.students : M.players).replace('{n}', String(provider.students)), '/students'),
      row('packages', M.packages, '/settings/payouts'),
      row('prices', M.prices, '/me/prices'),
      row('cancelRules', M.cancelRules, '/me/cancel-rules'),
    ]
    : [...(showSessions ? [row('sessions', M.sessions, '/sessions')] : []), row('start', M.startCoaching, '/settings/business?welcome=1')]

  const courtNames = actor.providerId
    ? await db.query<{ name: string }>(`SELECT name FROM courts WHERE provider_id = $1 ORDER BY sort_order, name, id`, [actor.providerId])
    : []
  const courtsDetail = courtNames.length ? courtNames.map((c) => c.name).join(', ') : null

  const settings: Row[] = [
    ...(kids.length ? [] : [row('addChild', M.addChild, '/settings/family#add')]),
    row('notifications', M.notifications, '/settings/account#notifications'),
    row('calendarSync', M.calendarSync, '/settings/calendar'),
    row('account', M.account, '/settings/account#account'),
    ...(provider
      ? [
        row('homeCourts', M.homeCourts, '/settings/coaching/courts', courtsDetail),
        row('coachGap', M.coachGap, '/settings/coaching/gap', provider.gapMinutes == null ? null : `${provider.gapMinutes} min`),
        row('cancelRules', M.cancelRules, '/me/cancel-rules', cancelDetail(provider.cancelWindowHours, provider.lateCancelFeePct)),
      ]
      : []),
    row('signOut', M.signOut, null, null, 'signOut'),
    row('delete', M.deleteAccount, '/settings/account#delete'),
  ]

  return {
    groups: [
      { key: 'you', title: M.you, rows: you },
      ...(kids.length ? [{ key: 'family' as const, title: M.family, rows: family }] : []),
      { key: 'money', title: M.moneyGroup, rows: money },
      { key: 'coaching', title: M.coaching, rows: coaching },
      { key: 'settings', title: M.settings, rows: settings },
    ],
  }
}
