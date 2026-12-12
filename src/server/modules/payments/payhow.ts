import { ERROR_REASONS, GET_PAID_COPY, nameList, PAY_HOW_COPY } from '@/lib/format'
import jsQR from 'jsqr'
import sharp, { type Metadata } from 'sharp'
import type { Db } from '../../db'
import { businessNow } from '../../business-clock'
import { canDrawQr } from '../../qr-svg'
import { fail } from '../../errors'
import { normalizePhone } from '../users/accounts'
import { PAY_METHODS, type CardTiming, type PayMethod, type OfferingCardTiming } from '@/lib/pay-methods'
import { processingFeeCents } from '@/lib/fees'
import { loadPayMethodSource, type PayMethodSource } from './pay-source'

export type QrKind = 'venmo' | 'zelle'

interface MethodChoice {
  value: PayMethod
  allowed: boolean
  reason: 'payouts_not_connected' | 'venmo_not_set_up' | 'zelle_not_set_up' | 'cash_off' | null
  message: string | null
}

export interface PayHow {
  venmoHandle: string | null
  venmoQr: string | null
  zelleQr: string | null
  zelleContact: string | null
  takesCash: boolean
  methodChoices: MethodChoice[]
}

type PayHowRow = Pick<PayMethodSource, 'venmoHandle' | 'venmoQr' | 'zelleQr' | 'zelleContact' | 'chargesEnabled' | 'hasAccount' | 'takesCash'>

async function row(db: Db, providerId: string): Promise<PayHowRow> {
  return loadPayMethodSource(db, providerId)
}

const METHOD_SETUP_MESSAGES = {
  payouts_not_connected: 'Connect payouts to take cards in the app.',
  venmo_not_set_up: 'Add your Venmo username in How you get paid.',
  zelle_not_set_up: 'Add your Zelle email or phone in How you get paid.',
  cash_off: 'Turn cash on in How you get paid first.',
} as const

function methodChoicesFor(r: Pick<PayHowRow, 'venmoHandle' | 'zelleQr' | 'zelleContact' | 'chargesEnabled' | 'hasAccount' | 'takesCash'>): MethodChoice[] {
  const blocked: Record<PayMethod, MethodChoice['reason']> = {
    card: r.chargesEnabled && r.hasAccount ? null : 'payouts_not_connected',
    venmo: r.venmoHandle ? null : 'venmo_not_set_up',
    zelle: r.zelleContact || r.zelleQr ? null : 'zelle_not_set_up',
    cash: r.takesCash ? null : 'cash_off',
  }
  return PAY_METHODS.map((value) => {
    const reason = blocked[value]
    return { value, allowed: !reason, reason, message: reason ? METHOD_SETUP_MESSAGES[reason] : null }
  })
}

export async function getPayHow(db: Db, providerId: string): Promise<PayHow> {
  const r = await row(db, providerId)
  return { venmoHandle: r.venmoHandle, venmoQr: r.venmoQr, zelleQr: r.zelleQr, zelleContact: r.zelleContact, takesCash: r.takesCash, methodChoices: methodChoicesFor(r) }
}

export interface GetPaidMethod { method: 'venmo' | 'zelle' | 'card' | 'cash'; on: boolean; summary: string; hasQr: boolean; reason: MethodChoice['reason'] }

export interface GetPaid extends PayHow { methods: GetPaidMethod[]; ready: boolean }

export async function getPaid(db: Db, providerId: string): Promise<GetPaid> {
  const source = await loadPayMethodSource(db, providerId)
  const choices = methodChoicesFor(source)
  const reasonOf = (m: PayMethod) => choices.find((c) => c.value === m)?.reason ?? null
  const cardOn = source.chargesEnabled && source.hasAccount
  const methods: GetPaidMethod[] = [
    { method: 'venmo', on: Boolean(source.venmoHandle), summary: source.venmoHandle ? `@${source.venmoHandle}` : GET_PAID_COPY.notSet, hasQr: Boolean(source.venmoQr), reason: reasonOf('venmo') },
    { method: 'zelle', on: Boolean(source.zelleContact || source.zelleQr), summary: source.zelleContact ?? (source.zelleQr ? GET_PAID_COPY.qrOnly : GET_PAID_COPY.notSet), hasQr: Boolean(source.zelleQr), reason: reasonOf('zelle') },
    { method: 'card', on: cardOn, summary: cardOn ? GET_PAID_COPY.payoutsConnected : GET_PAID_COPY.payoutsNotConnected, hasQr: false, reason: reasonOf('card') },
    { method: 'cash', on: source.takesCash, summary: source.takesCash ? GET_PAID_COPY.on : GET_PAID_COPY.off, hasQr: false, reason: reasonOf('cash') },
  ]
  return { venmoHandle: source.venmoHandle, venmoQr: source.venmoQr, zelleQr: source.zelleQr, zelleContact: source.zelleContact, takesCash: source.takesCash, methodChoices: choices, methods, ready: source.paySetUp }
}

function normalizeVenmoHandle(raw: string): string {
  const handle = raw.trim().replace(/^@/, '')
  if (!/^[A-Za-z0-9_-]{5,30}$/.test(handle)) throw fail.badRequest('Enter your Venmo username, like @alex-rivera.', { reason: 'venmo_handle_invalid' })
  return handle
}

function normalizeZelleContact(raw: string): string {
  const value = raw.trim()
  if (value.includes('@')) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) || value.length > 254) throw fail.badRequest('Enter the email or mobile number your Zelle uses.', { reason: 'zelle_contact_invalid' })
    return value.toLowerCase()
  }
  try {
    const phone = normalizePhone(value)
    if (phone?.startsWith('+1') && phone.length === 12) return phone
  } catch { }
  throw fail.badRequest('Enter the email or mobile number your Zelle uses.', { reason: 'zelle_contact_invalid' })
}

async function titlesUsing(db: Db, providerId: string, method: PayMethod): Promise<{ titles: string[]; owedCount: number }> {
  const rows = await db.query<{ title: string }>(
    `SELECT title FROM offerings WHERE provider_id = $1 AND status = 'active' AND $2 = ANY(pay_methods)
     UNION ALL
     SELECT e.title FROM events e WHERE e.creator_provider_id = $1 AND e.status IN ('draft','published') AND $2 = ANY(e.pay_methods)
       AND EXISTS (SELECT 1 FROM event_days d WHERE d.event_id = e.id AND d.ends_at > $3::timestamptz)
     ORDER BY 1`, [providerId, method, businessNow()])
  const [{ owed }] = await db.query<{ owed: number }>(
    `SELECT (SELECT count(*) FROM bookings b WHERE b.provider_id = $1 AND b.pay_method = $2 AND b.payment_status IN ('due','failed') AND b.status IN ('confirmed','attended','late_cancelled','no_show'))::int
       + (SELECT count(*) FROM event_registrations r WHERE r.provider_id = $1 AND r.pay_method = $2 AND r.payment_status IN ('due','failed') AND r.status = 'confirmed')::int AS owed`, [providerId, method])
  return { titles: [...new Set(rows.map((r) => r.title))], owedCount: owed }
}

export async function checkMethods(db: Db, providerId: string, priceCents: number, methods: PayMethod[], cardTiming?: OfferingCardTiming | null): Promise<{ methods: PayMethod[]; cardTiming: OfferingCardTiming | null }> {
  if (priceCents <= 0) {
    if (methods.length) throw fail.badRequest(ERROR_REASONS.price_required, { reason: 'price_required' })
    return { methods: [], cardTiming: null }
  }
  const chosen = PAY_METHODS.filter((m) => methods.includes(m))
  if (!chosen.length) throw fail.badRequest('Choose at least one way to pay, or make it free.', { reason: 'no_payment_method' })
  const choices = methodChoicesFor(await row(db, providerId))
  for (const m of chosen) {
    const c = choices.find((x) => x.value === m)!
    if (!c.allowed) throw fail.badRequest(c.message!, { reason: 'method_not_set_up', method: m })
  }
  const timing = chosen.includes('card') ? cardTiming ?? 'at_booking' : null
  return { methods: chosen, cardTiming: timing }
}

async function refuseIfInUse(db: Db, providerId: string, method: PayMethod) {
  const { titles, owedCount } = await titlesUsing(db, providerId, method)
  if (titles.length || owedCount) {
    const label = method === 'venmo' ? 'Venmo' : method === 'zelle' ? 'Zelle' : 'cash'
    const shown = titles.length > 3 ? [...titles.slice(0, 3), `${titles.length - 3} more`] : titles
    const offered = titles.length ? `${nameList(shown)} still take${titles.length === 1 ? 's' : ''} ${label}. Change ${titles.length === 1 ? 'it' : 'them'} first.` : ''
    const owed = owedCount ? `${owedCount} ${owedCount === 1 ? 'player hasn’t' : 'players haven’t'} paid you by ${label} yet. Mark them paid or drop the charge first.` : ''
    throw fail.conflict([offered, owed].filter(Boolean).join(' '), { reason: 'method_in_use', method, titles, owedCount })
  }
}

export async function updatePayHow(db: Db, providerId: string, input: { venmoHandle?: string | null; zelleContact?: string | null; takesCash?: boolean }): Promise<PayHow> {
  const handle = input.venmoHandle === undefined ? undefined : input.venmoHandle?.trim() ? normalizeVenmoHandle(input.venmoHandle) : null
  const contact = input.zelleContact === undefined ? undefined : input.zelleContact?.trim() ? normalizeZelleContact(input.zelleContact) : null
  if (handle === null) await refuseIfInUse(db, providerId, 'venmo')
  if (input.takesCash === false) await refuseIfInUse(db, providerId, 'cash')
  const now = await row(db, providerId)
  if (contact === null && !now.zelleQr) await refuseIfInUse(db, providerId, 'zelle')
  const after = { ...now, venmoHandle: handle === undefined ? now.venmoHandle : handle, zelleContact: contact === undefined ? now.zelleContact : contact, takesCash: input.takesCash ?? now.takesCash }
  if ((handle === null || contact === null || input.takesCash === false) && !methodChoicesFor(after).some((c) => c.allowed)) {
    throw fail.badRequest(PAY_HOW_COPY.lastMethod, { reason: 'last_method' })
  }
  await db.query(
    `UPDATE providers SET venmo_handle = CASE WHEN $2::boolean THEN $3 ELSE venmo_handle END,
       zelle_contact = CASE WHEN $4::boolean THEN $5 ELSE zelle_contact END, takes_cash = COALESCE($6, takes_cash), pay_setup_at = COALESCE(pay_setup_at, CASE WHEN $7::boolean THEN now() END), updated_at = now() WHERE id = $1`,
    [providerId, handle !== undefined, handle ?? null, contact !== undefined, contact ?? null, input.takesCash ?? null, Boolean(handle) || Boolean(contact) || input.takesCash === true])
  return getPayHow(db, providerId)
}

export const MAX_QR_BASE64 = 4_000_000
const MAX_QR_TEXT = 1000

export function qrKindOf(text: string): QrKind | null {
  let host: string
  try { host = new URL(text).hostname.toLowerCase() } catch { return null }
  if (host === 'venmo.com' || host.endsWith('.venmo.com')) return 'venmo'
  if (host === 'zellepay.com' || host.endsWith('.zellepay.com')) return 'zelle'
  return null
}

async function decodeQr(image: Buffer): Promise<string | null> {
  let meta: Metadata
  try { meta = await sharp(image).metadata() } catch { throw fail.badRequest('We couldn’t read this image. Use a PNG or JPEG.', { reason: 'image_invalid' }) }
  const widest = Math.max(meta.width ?? 0, meta.height ?? 0)
  for (const size of [Math.min(widest, 1600), 1000, 600].filter((s, i, all) => s > 0 && s <= widest && all.indexOf(s) === i)) {
    const { data, info } = await sharp(image).rotate().resize({ width: size, height: size, fit: 'inside' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    const found = jsQR(new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength), info.width, info.height)
    if (found?.data) return found.data
  }
  return null
}

export async function uploadQr(db: Db, providerId: string, input: { kind: QrKind; data: string }): Promise<PayHow> {
  if (input.data.length > MAX_QR_BASE64) throw fail.badRequest('This image is too large. Use a screenshot under 3 MB.', { reason: 'image_too_large' })
  const text = (await decodeQr(Buffer.from(input.data, 'base64')))?.trim()
  if (!text || text.length > MAX_QR_TEXT || /[\u0000-\u001f]/.test(text) || !canDrawQr(text)) throw fail.badRequest('We couldn’t find a QR code in this image.', { reason: 'qr_not_found' })
  const kind = qrKindOf(text)
  if (kind && kind !== input.kind) {
    const [is, want] = kind === 'venmo' ? ['Venmo', 'Zelle'] : ['Zelle', 'Venmo']
    throw fail.badRequest(`This is a ${is} QR code. Upload your ${want} QR code here.`, { reason: 'qr_wrong_kind' })
  }
  await db.query(`UPDATE providers SET ${input.kind === 'venmo' ? 'venmo_qr' : 'zelle_qr'} = $2, pay_setup_at = COALESCE(pay_setup_at, now()), updated_at = now() WHERE id = $1`, [providerId, text])
  return getPayHow(db, providerId)
}

export async function removeQr(db: Db, providerId: string, kind: QrKind): Promise<PayHow> {
  if (kind === 'zelle' && !(await row(db, providerId)).zelleContact) await refuseIfInUse(db, providerId, 'zelle')
  await db.query(`UPDATE providers SET ${kind === 'venmo' ? 'venmo_qr' : 'zelle_qr'} = NULL, updated_at = now() WHERE id = $1`, [providerId])
  return getPayHow(db, providerId)
}

export interface PayOption { method: PayMethod; priceCents: number; processingFeeCents: number; totalCents: number; cardTiming: CardTiming | null }

export function payOptionsFor(p: { priceCents: number; methods: PayMethod[]; cardTiming?: CardTiming | null; takesCards: boolean }): PayOption[] {
  if (p.priceCents <= 0) return []
  return PAY_METHODS.filter((m) => p.methods.includes(m) && (m !== 'card' || p.takesCards)).map((method) => {
    const fee = method === 'card' ? processingFeeCents(p.priceCents) : 0
    return { method, priceCents: p.priceCents, processingFeeCents: fee, totalCents: p.priceCents + fee, cardTiming: method === 'card' ? p.cardTiming ?? 'at_booking' : null }
  })
}

export interface PayChoice { payMethod: PayMethod | null; cardTiming: CardTiming | null }

export function choosePayMethod(p: { priceCents: number; methods: PayMethod[]; cardTiming?: CardTiming | null; takesCards: boolean }, requested: PayMethod | null | undefined, creditInstead = false): PayChoice {
  const options = payOptionsFor(p)
  if (p.priceCents <= 0) return { payMethod: null, cardTiming: null }
  const pick = (o: PayOption): PayChoice => ({ payMethod: o.method, cardTiming: o.cardTiming })
  const cardOff = () => fail.paymentRequired('This coach isn’t set up to take card payments right now.', { reason: 'coach_cannot_take_cards' })
  if (requested) {
    const option = options.find((o) => o.method === requested)
    if (option) return pick(option)
    if (requested === 'card' && p.methods.includes('card')) throw cardOff()
    throw fail.badRequest('That way to pay isn’t offered here.', { reason: 'method_not_accepted' })
  }
  if (creditInstead) return { payMethod: null, cardTiming: null }
  if (options.length === 1) return pick(options[0])
  if (!options.length) throw cardOff()
  throw fail.badRequest('Choose how you’ll pay.', { reason: 'method_required' })
}
