import { formatMoney, ME_COPY as M, TIER_LABELS, type Tier } from '@/lib/format'
import { appUrl } from '../../config'
import { maybeOne, type Db } from '../../db'
import { moneySummary } from '../payments/account'
import { familyToPay } from '../payments/to-pay'
import type { Actor } from './accounts'

interface Row { key: string; title: string; detail: string | null; path: string | null; action: 'share' | 'signOut' | null; share?: { url: string; text: string } }
interface Group { key: 'you' | 'family' | 'money' | 'coaching' | 'settings'; title: string; rows: Row[] }

type Level = { utrSingles: number | null; utrDoubles: number | null; ntrp: number | null; wtn: number | null; tier: Tier | null }

function levelText(p: Level | null): string | null {
  if (!p) return null
  const parts = [p.utrSingles != null ? `UTR ${p.utrSingles}` : null, p.ntrp != null ? `NTRP ${p.ntrp}` : null, p.wtn != null ? `WTN ${p.wtn}` : null].filter(Boolean)
  return parts.length ? parts.join(' · ') : p.tier ? TIER_LABELS[p.tier] : null
}

const row = (key: string, title: string, path: string | null, detail: string | null = null, action: Row['action'] = null): Row => ({ key, title, detail, path, action })

const LEVEL_COLUMNS = `utr_singles::float AS "utrSingles", utr_doubles::float AS "utrDoubles", ntrp::float AS ntrp, wtn::float AS wtn, tier`

export async function mePage(db: Db, actor: Actor): Promise<{ groups: Group[] }> {
  const me = await maybeOne<Level & { name: string }>(db, `SELECT display_name AS name, ${LEVEL_COLUMNS} FROM players WHERE id = $1`, [actor.playerId])
  const provider = actor.providerId
    ? await maybeOne<{ slug: string; coaching: boolean; hitting: boolean; offers: number; certs: number }>(db,
      `SELECT pr.slug, pr.offers_coaching AS coaching, pr.offers_hitting AS hitting,
         (SELECT count(*)::int FROM offerings o WHERE o.provider_id = pr.id AND o.status = 'active') AS offers,
         (SELECT count(*)::int FROM provider_certifications c WHERE c.provider_id = pr.id) AS certs
       FROM providers pr WHERE pr.id = $1`, [actor.providerId])
    : null
  const kids = await db.query<Level & { id: string; name: string }>(`SELECT id, display_name AS name, ${LEVEL_COLUMNS} FROM players WHERE guardian_user_id = $1 ORDER BY created_at, id`, [actor.userId])
  const toPay = await familyToPay(db, actor.userId)
  const earned = actor.providerId ? await moneySummary(db, actor.providerId) : null

  const you: Row[] = [row('profile', actor.displayName || me?.name || '', '/settings/account#profile', levelText(me) ?? M.addRating)]
  if (provider) {
    const url = `${appUrl()}/p/${provider.slug}`
    you.push(row('publicPage', M.publicPage, `/p/${provider.slug}`), { ...row('share', M.share, null, null, 'share'), share: { url, text: M.shareText.replace('{url}', url) } })
  }

  const family: Row[] = [...kids.map((k) => row(`kid:${k.id}`, k.name, `/settings/family#${k.id}`, levelText(k) ?? M.addKidRating.replace('{name}', k.name.trim().split(/\s+/)[0]))), row('addChild', M.addChild, '/settings/family#add')]

  const moneyLine = [toPay && toPay.totalCents > 0 ? M.toPay.replace('{amount}', formatMoney(toPay.totalCents)) : null, earned ? M.earned.replace('{amount}', formatMoney(earned.collectedCents)) : null].filter(Boolean).join(' · ')
  const money: Row[] = [row('money', moneyLine || M.nothingToPay, '/money')]

  const offered = provider?.offers ? M.offerCount.replace('{n}', String(provider.offers)).replace('{things}', provider.offers === 1 ? 'thing' : 'things') : M.offerNone
  const coaching: Row[] = provider
    ? [
      provider.coaching ? row('offer', M.offer, '/lessons', offered) : row('offer', M.hitting, '/hitting', offered),
      row('packages', M.packages, '/settings/payouts'),
      row('prices', M.prices, '/settings/business#rates'),
      row('cancelRules', M.cancelRules, '/settings/business#cancel-rules'),
      row('bio', M.bio, '/settings/business#profile'),
      row('places', M.places, '/settings/business#courts'),
      row('certifications', M.certifications, '/settings/business#certifications', provider.certs ? String(provider.certs) : null),
    ]
    : [row('start', M.startCoaching, '/settings/business?welcome=1')]

  const settings: Row[] = [
    ...(kids.length ? [] : [row('addChild', M.addChild, '/settings/family#add')]),
    row('notifications', M.notifications, '/settings/account#notifications'),
    row('calendarSync', M.calendarSync, '/settings/calendar'),
    row('account', M.account, '/settings/account#account'),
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
