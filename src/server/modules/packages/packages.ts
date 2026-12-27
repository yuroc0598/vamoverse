import { z } from 'zod'
import { OFFERING_KINDS, type OfferingKind } from '@/lib/format'
import { maybeOne, type Db } from '../../db'
import { fail } from '../../errors'
import { newId } from '../../ids'
import { positivePrice } from '../../schemas'
import { processingFeeCents } from '@/lib/fees'

export interface Package {
  id: string
  providerId: string
  name: string
  credits: number
  priceCents: number
  processingFeeCents: number
  totalCents: number
  validDays: number | null
  durationMinutes: number | null
  kinds: OfferingKind[]
  active: boolean
  deletedAt: Date | null
}

export interface PackagePurchase {
  id: string
  packageId: string
  providerId: string
  providerName: string
  ownerUserId: string
  name: string
  kinds: OfferingKind[]
  creditsTotal: number
  creditsUsed: number
  status: 'pending' | 'active' | 'refunded' | 'canceled'
  durationMinutes: number | null
  expiresAt: Date | null
}

const PACKAGE_COLUMNS = `k.id, k.provider_id AS "providerId", k.name, k.credits, k.price_cents AS "priceCents",
  k.valid_days AS "validDays", k.duration_minutes AS "durationMinutes", k.kinds, k.active, k.deleted_at AS "deletedAt"`

const PURCHASE_COLS = `pp.id, pp.package_id AS "packageId", pp.provider_id AS "providerId", u.display_name AS "providerName",
  pp.owner_user_id AS "ownerUserId", COALESCE(pp.name, k.name) AS name, pp.kinds, pp.credits_total AS "creditsTotal", pp.credits_used AS "creditsUsed",
  pp.status, pp.duration_minutes AS "durationMinutes", pp.expires_at AS "expiresAt"`;
const PURCHASE_FROM = `FROM package_purchases pp JOIN packages k ON k.id = pp.package_id
  JOIN providers pr ON pr.id = pp.provider_id JOIN users u ON u.id = pr.user_id`;
const PURCHASE_SELECT = `SELECT ${PURCHASE_COLS} ${PURCHASE_FROM}`

const CLIENT_PACKAGE_ID = /^pkg_[0-9a-f]{32}$/

const soldByLength = (kinds: readonly OfferingKind[]): boolean => kinds.includes('private') || kinds.includes('hitting')

export const packageInput = z.object({
  id: z.string().optional(),
  name: z.string().trim().min(1).max(80),
  credits: z.number().int().min(1).max(100),
  priceCents: positivePrice,
  validDays: z.number().int().min(7).max(730).nullish().transform((v) => v ?? null),
  durationMinutes: z.number().int().min(15).max(480).nullish(),
  kinds: z.array(z.enum(OFFERING_KINDS)).min(1, 'Select at least one lesson type.').refine((kinds) => new Set(kinds).size === kinds.length, 'Pick each lesson type once.'),
  active: z.boolean().default(true),
}).superRefine((input, ctx) => {
  if (soldByLength(input.kinds) && input.durationMinutes == null) {
    ctx.addIssue({ code: 'custom', path: ['durationMinutes'], message: input.kinds.every((k) => k === 'private') ? 'Enter the private lesson length.' : 'Enter the lesson length.' })
  }
}).transform((input) => ({
  ...input,
  kinds: OFFERING_KINDS.filter((kind) => input.kinds.includes(kind)),
  durationMinutes: soldByLength(input.kinds) ? input.durationMinutes! : null,
}))

type PackageRow = Omit<Package, 'processingFeeCents' | 'totalCents'>
const withFee = (k: PackageRow): Package => {
  const fee = processingFeeCents(k.priceCents)
  return { ...k, processingFeeCents: fee, totalCents: k.priceCents + fee }
}

const SOLD_BY_LENGTH: readonly OfferingKind[] = ['private', 'hitting']

export function packUsable(pack: Pick<Package, 'active' | 'kinds' | 'durationMinutes'>): boolean {
  return pack.active && pack.kinds.length > 0 && (!pack.kinds.some((k) => SOLD_BY_LENGTH.includes(k)) || pack.durationMinutes !== null)
}

const USABLE_PACK_SQL = `k.active AND cardinality(k.kinds) > 0 AND (NOT (k.kinds && ARRAY['private','hitting']::text[]) OR k.duration_minutes IS NOT NULL)`

export async function listPackages(db: Db, providerId: string, opts: { activeOnly?: boolean } = {}): Promise<Package[]> {
  return (await db.query<PackageRow>(
    `SELECT ${PACKAGE_COLUMNS} FROM packages k WHERE k.provider_id = $1 AND k.deleted_at IS NULL ${opts.activeOnly ? `AND ${USABLE_PACK_SQL}` : ''} ORDER BY k.price_cents, k.id`, [providerId])).map(withFee)
}

export async function getPackage(db: Db, packageId: string): Promise<Package | null> {
  const row = await maybeOne<PackageRow>(db, `SELECT ${PACKAGE_COLUMNS} FROM packages k WHERE k.id = $1`, [packageId])
  return row && withFee(row)
}

export async function lockPackageForSale(t: Db, packageId: string): Promise<Package | null> {
  const row = await maybeOne<PackageRow>(t, `SELECT ${PACKAGE_COLUMNS} FROM packages k WHERE k.id = $1 FOR SHARE`, [packageId])
  return row && withFee(row)
}

export async function savePackage(db: Db, providerId: string, input: z.output<typeof packageInput>): Promise<Package> {
  const values = [input.name, input.credits, input.priceCents, input.validDays, input.kinds, input.active, input.durationMinutes]
  const rows = input.id && !CLIENT_PACKAGE_ID.test(input.id)
    ? await db.query<PackageRow>(
      `UPDATE packages k SET name = $3, credits = $4, price_cents = $5, valid_days = $6, kinds = $7, active = $8, duration_minutes = $9
       WHERE k.id = $1 AND k.provider_id = $2 AND k.deleted_at IS NULL RETURNING ${PACKAGE_COLUMNS}`, [input.id, providerId, ...values])
    : await db.query<PackageRow>(
      `INSERT INTO packages AS k (id, provider_id, name, credits, price_cents, valid_days, kinds, active, duration_minutes)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, credits = EXCLUDED.credits, price_cents = EXCLUDED.price_cents, valid_days = EXCLUDED.valid_days,
         kinds = EXCLUDED.kinds, active = EXCLUDED.active, duration_minutes = EXCLUDED.duration_minutes
       WHERE k.provider_id = EXCLUDED.provider_id AND k.deleted_at IS NULL RETURNING ${PACKAGE_COLUMNS}`, [input.id ?? newId('pkg'), providerId, ...values])
  if (!rows[0]) throw fail.notFound('Package')
  return withFee(rows[0])
}

export async function deletePackage(db: Db, providerId: string, packageId: string): Promise<{ deleted: boolean }> {
  const rows = await db.query<{ id: string }>(
    `UPDATE packages k SET deleted_at = now() WHERE k.id = $1 AND k.provider_id = $2 RETURNING k.id`, [packageId, providerId])
  if (!rows[0]) throw fail.notFound('Package')
  return { deleted: true }
}

export async function createPurchase(db: Db, pkg: Package, ownerUserId: string, requestId?: string): Promise<string> {
  if (!packUsable(pkg)) throw fail.conflict('This prepaid pack is no longer offered.')
  if (requestId) {
    const existing = await maybeOne<{ id: string }>(db,
      `SELECT id FROM package_purchases WHERE owner_user_id = $1 AND request_id = $2`, [ownerUserId, requestId])
    if (existing) return existing.id
  }
  const id = newId('pkp')
  const inserted = await db.query<{ id: string }>(
    `INSERT INTO package_purchases (id, package_id, provider_id, owner_user_id, kinds, credits_total, duration_minutes, request_id,
       name, price_cents, valid_days, terms_kept)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, true) ON CONFLICT (owner_user_id, request_id) WHERE request_id IS NOT NULL DO NOTHING RETURNING id`,
    [id, pkg.id, pkg.providerId, ownerUserId, pkg.kinds, pkg.credits, pkg.durationMinutes, requestId ?? null, pkg.name, pkg.priceCents, pkg.validDays])
  if (inserted[0]) return inserted[0].id
  return (await maybeOne<{ id: string }>(db,
    `SELECT id FROM package_purchases WHERE owner_user_id = $1 AND request_id = $2`, [ownerUserId, requestId!]))!.id
}

export async function activatePurchase(db: Db, purchaseId: string): Promise<void> {
  await db.query(
    `UPDATE package_purchases pp SET status = 'active', confirmed_at = now(), name = COALESCE(pp.name, k.name), price_cents = COALESCE(pp.price_cents, k.price_cents),
       valid_days = CASE WHEN pp.terms_kept THEN pp.valid_days ELSE k.valid_days END, terms_kept = true,
       expires_at = now() + make_interval(days => CASE WHEN pp.terms_kept THEN pp.valid_days ELSE k.valid_days END)
     FROM packages k WHERE pp.id = $1 AND k.id = pp.package_id AND pp.status = 'pending'`, [purchaseId])
}

export async function cancelPurchase(db: Db, purchaseId: string): Promise<void> {
  await db.query(`UPDATE package_purchases SET status = 'canceled' WHERE id = $1 AND status = 'pending'`, [purchaseId])
}

export interface PurchaseDetail extends PackagePurchase {
  payMethod: 'card' | 'venmo' | 'zelle' | 'cash' | null
  priceCents: number
}

export async function getPurchase(db: Db, purchaseId: string): Promise<PurchaseDetail | null> {
  return maybeOne<PurchaseDetail>(db,
    `SELECT pp.id, pp.package_id AS "packageId", pp.provider_id AS "providerId", u.display_name AS "providerName",
       pp.owner_user_id AS "ownerUserId", COALESCE(pp.name, k.name) AS name, pp.kinds, pp.credits_total AS "creditsTotal", pp.credits_used AS "creditsUsed",
       pp.status, pp.duration_minutes AS "durationMinutes", pp.expires_at AS "expiresAt",
       pp.pay_method AS "payMethod", COALESCE(pp.price_cents, k.price_cents) AS "priceCents"
     FROM package_purchases pp JOIN packages k ON k.id = pp.package_id
       JOIN providers pr ON pr.id = pp.provider_id JOIN users u ON u.id = pr.user_id
     WHERE pp.id = $1`, [purchaseId])
}

export interface CreditTarget {
  kind: OfferingKind
  durationMinutes: number | null
}

const ELIGIBLE_CREDITS = `owner_user_id = $1 AND provider_id = $2 AND status = 'active' AND credits_used < credits_total
  AND $3::text = ANY(kinds) AND ($3 NOT IN ('private', 'hitting') OR duration_minutes = $4)
  AND (expires_at IS NULL OR expires_at > now())`

export async function lockUsableCredit(db: Db, ownerUserId: string, providerId: string, target: CreditTarget): Promise<string | null> {
  const row = await maybeOne<{ id: string }>(db,
    `SELECT id FROM package_purchases WHERE ${ELIGIBLE_CREDITS}
     ORDER BY expires_at NULLS LAST, created_at, id LIMIT 1 FOR UPDATE`, [ownerUserId, providerId, target.kind, target.durationMinutes])
  return row?.id ?? null
}

export async function spendCredit(db: Db, purchaseId: string): Promise<void> {
  await db.query(`UPDATE package_purchases SET credits_used = credits_used + 1 WHERE id = $1`, [purchaseId])
}

export async function returnCredit(db: Db, purchaseId: string): Promise<void> {
  await db.query(`UPDATE package_purchases SET credits_used = GREATEST(0, credits_used - 1) WHERE id = $1`, [purchaseId])
}

export async function creditBalance(db: Db, ownerUserId: string, providerId: string, target: CreditTarget): Promise<number> {
  const row = await maybeOne<{ left: number }>(db,
    `SELECT COALESCE(sum(credits_total - credits_used), 0)::int AS left FROM package_purchases WHERE ${ELIGIBLE_CREDITS}`,
    [ownerUserId, providerId, target.kind, target.durationMinutes])
  return row?.left ?? 0
}

export async function listPurchases(db: Db, where: { ownerUserId?: string; providerId?: string }): Promise<PackagePurchase[]> {
  return db.query<PackagePurchase>(
    `${PURCHASE_SELECT} WHERE pp.status IN ('active','refunded') AND ($1::text IS NULL OR pp.owner_user_id = $1) AND ($2::text IS NULL OR pp.provider_id = $2)
     ORDER BY pp.created_at DESC, pp.id DESC LIMIT 200`, [where.ownerUserId ?? null, where.providerId ?? null])
}

export interface PendingPurchase extends PackagePurchase {
  priceCents: number
  payMethod: string | null
}

/** The player's own pack purchases still waiting for the coach to confirm
 *  (Home pending-pack row). Pending only; active credits live in clients. */
export async function pendingPurchases(db: Db, ownerUserId: string): Promise<PendingPurchase[]> {
  return db.query<PendingPurchase>(
    `SELECT ${PURCHASE_COLS}, COALESCE(pp.price_cents, k.price_cents) AS "priceCents", pp.pay_method AS "payMethod" ${PURCHASE_FROM}
     WHERE pp.status = 'pending' AND pp.owner_user_id = $1
     ORDER BY pp.created_at DESC, pp.id DESC LIMIT 50`, [ownerUserId])
}
