import { CANCEL_COPY, CLAIMS_COPY, formatMoney, nameList, NO_SHOW_COPY } from '@/lib/format'
import { datesList, formatDateTime } from '@/lib/time'
import { collectionOf, type CardTiming, type PayMethod } from '@/lib/pay-methods'
import { cardQuote } from '@/lib/fees'
import type { Db } from '../../db'
import { OPEN_SQL } from './status'

const fill = (text: string, values: Record<string, string | number>) => Object.entries(values).reduce((s, [k, v]) => s.replaceAll(`{${k}}`, String(v)), text)
const firstName = (name: string) => name.trim().split(/\s+/)[0] || name
const pct = (cents: number, percent: number) => Math.round((cents * percent) / 100)
const HOW: Record<string, string> = { cash: 'in cash', venmo: 'by Venmo', zelle: 'by Zelle' }
const PAY_LABEL: Record<string, string> = { venmo: 'Venmo', zelle: 'Zelle' }

export interface MoneyRow {
  playerName: string; payerName: string; payMethod: PayMethod | null; paymentStatus: string; priceCents: number; status?: string
  sentCents: number | null; sentMethod: string | null; sentAt: Date | string | null; notReceivedAt: Date | string | null; cardLeftCents?: number; cardCents?: number; cardTiming?: CardTiming | null
}

export const CARD_LEFT_SQL = (ref: string) => `(SELECT COALESCE(sum(p.amount_cents - p.refund_requested_cents + p.processing_fee_cents - p.fee_refund_requested_cents), 0)
  FROM payments p WHERE p.booking_id = ${ref} AND p.status IN ('succeeded','partially_refunded'))::int`

const UNPAID = ['due', 'failed', 'charging']
const claimed = (r: MoneyRow) => (r.sentAt && !r.notReceivedAt && UNPAID.includes(r.paymentStatus) ? r.sentCents ?? r.priceCents : 0)

export function noShowConfirmText(r: MoneyRow, session: { noShowFeePct: number; cardTiming: CardTiming | null }): string {
  const fee = pct(r.priceCents, session.noShowFeePct)
  const first = firstName(r.playerName)
  const sent = claimed(r)
  let money: string
  if (sent || r.paymentStatus === 'paid_external') {
    const paid = sent || r.priceCents
    const back = Math.max(0, paid - fee)
    const how = HOW[r.sentMethod ?? r.payMethod ?? 'cash'] ?? 'in cash'
    money = !back ? fill(NO_SHOW_COPY.cardAllKept, { amount: formatMoney(paid) }) : fee ? fill(NO_SHOW_COPY.outsideKept, { fee: formatMoney(fee), back: formatMoney(back), how }) : fill(NO_SHOW_COPY.outsideAllBack, { amount: formatMoney(paid), how })
  } else if (r.paymentStatus === 'paid') {
    money = fee >= r.priceCents ? fill(NO_SHOW_COPY.cardAllKept, { amount: formatMoney(r.priceCents) }) : fee ? fill(NO_SHOW_COPY.cardKept, { fee: formatMoney(fee), back: formatMoney(r.priceCents - fee) }) : fill(NO_SHOW_COPY.cardAllBack, { amount: formatMoney(Math.max(r.priceCents, r.cardLeftCents ?? 0)) })
  } else if (r.paymentStatus === 'credit') {
    money = fee ? NO_SHOW_COPY.packageUsed : NO_SHOW_COPY.packageBack
  } else if (UNPAID.includes(r.paymentStatus)) {
    if (!fee) money = NO_SHOW_COPY.noFee
    else if (collectionOf({ payMethod: r.payMethod, cardTiming: r.cardTiming ?? session.cardTiming }) === 'card_after') money = fill(NO_SHOW_COPY.cardFee, { payer: r.payerName, total: formatMoney(cardQuote(fee).totalCents), fee: formatMoney(fee) })
    else money = fill(NO_SHOW_COPY.paysFee, { payer: r.payerName, fee: formatMoney(fee), how: r.payMethod && HOW[r.payMethod] ? ` ${HOW[r.payMethod]}` : '' })
  } else {
    money = NO_SHOW_COPY.nothingToPay
  }
  return fill(NO_SHOW_COPY.confirm, { name: r.playerName, money, payer: firstName(r.payerName) || first })
}

type Line = { line: string; kind: 'card' | 'outside' | 'package' | 'unpaid' | 'invited'; outside: number; name: string }

function moneyLine(r: MoneyRow): Line {
  const sent = claimed(r)
  const payer = r.payerName || r.playerName
  if (r.status === 'invited') {
    const who = r.payerName && r.payerName !== r.playerName ? firstName(r.playerName) : r.playerName
    return { line: fill(CANCEL_COPY.inviteWithdrawn, { name: who }), kind: 'invited', outside: 0, name: who }
  }
  if ((r.cardLeftCents ?? 0) > 0 && r.paymentStatus !== 'paid' && r.paymentStatus !== 'credit') {
    const outside = sent || (r.paymentStatus === 'paid_external' ? Math.max(0, r.priceCents - (r.cardCents ?? 0)) : 0)
    const how = sent ? `by ${PAY_LABEL[r.sentMethod ?? 'venmo'] ?? 'Venmo'}` : HOW[r.payMethod ?? 'cash'] ?? 'in cash'
    const card = fill(CANCEL_COPY.cardBack, { name: payer, amount: formatMoney(r.cardLeftCents!) })
    return { line: outside ? `${card} ${fill(CANCEL_COPY.outsideBack, { name: payer, amount: formatMoney(outside), how })}` : card, kind: 'card', outside, name: r.playerName }
  }
  if (sent && r.paymentStatus !== 'paid_external') {
    return { line: fill(CLAIMS_COPY.claimBack, { name: payer, amount: formatMoney(sent), method: PAY_LABEL[r.sentMethod ?? 'venmo'] ?? 'Venmo' }), kind: 'outside', outside: sent, name: r.playerName }
  }
  if (r.paymentStatus === 'paid_external') {
    const amount = r.priceCents
    return { line: fill(CANCEL_COPY.outsideBack, { name: payer, amount: formatMoney(amount), how: HOW[r.payMethod ?? 'cash'] ?? 'in cash' }), kind: 'outside', outside: amount, name: r.playerName }
  }
  if (r.paymentStatus === 'paid') return { line: fill(CANCEL_COPY.cardBack, { name: payer, amount: formatMoney(Math.max(r.priceCents, r.cardLeftCents ?? 0)) }), kind: 'card', outside: 0, name: r.playerName }
  if (r.paymentStatus === 'credit') return { line: fill(CANCEL_COPY.packageBack, { name: r.playerName }), kind: 'package', outside: 0, name: r.playerName }
  return { line: fill(CANCEL_COPY.notPaid, { name: payer }), kind: 'unpaid', outside: 0, name: payer }
}

function groupedLines(rows: (MoneyRow & { startsAt: Date | string; timezone: string })[]): string[] {
  const players = [...new Set(rows.map((r) => r.playerName))]
  const out: string[] = []
  for (const name of players) {
    const mine = rows.filter((r) => r.playerName === name)
    const kinds = new Map<Line['kind'], { rows: typeof mine; lines: Line[] }>()
    for (const r of mine) {
      const line = moneyLine(r)
      const k = kinds.get(line.kind) ?? { rows: [], lines: [] }
      k.rows.push(r)
      k.lines.push(line)
      kinds.set(line.kind, k)
    }
    const payer = mine[0].payerName || name
    for (const [kind, k] of kinds) {
      const dates = datesList(k.rows.map((r) => r.startsAt), k.rows[0].timezone)
      const total = k.rows.reduce((sum, r) => sum + (kind === 'card' ? Math.max(r.priceCents, r.cardLeftCents ?? 0) : kind === 'outside' ? (claimed(r) || r.priceCents) : 0), 0)
      const text = kind === 'card' ? fill(CANCEL_COPY.cardBack, { name: payer, amount: formatMoney(total) })
        : kind === 'outside' ? fill(CANCEL_COPY.outsideBack, { name: payer, amount: formatMoney(total), how: HOW[k.rows[0].sentMethod ?? k.rows[0].payMethod ?? 'cash'] ?? 'in cash' })
          : kind === 'package' ? fill(CANCEL_COPY.packageBackMany, { name })
            : kind === 'invited' ? fill(CANCEL_COPY.inviteWithdrawn, { name: payer !== name ? firstName(name) : name })
            : players.length === 1 ? CANCEL_COPY.notPaidPlain : fill(CANCEL_COPY.notPaid, { name: payer })
      out.push(`${dates}: ${text}`)
    }
  }
  return out
}

export function moneyLines(rows: (MoneyRow & { startsAt?: Date | string; timezone?: string })[]): string[] {
  const counts = new Map<string, number>()
  for (const r of rows) counts.set(r.playerName, (counts.get(r.playerName) ?? 0) + 1)
  if (rows.every((r) => r.startsAt && r.timezone) && [...counts.values()].some((n) => n > 1)) return groupedLines(rows as (MoneyRow & { startsAt: Date | string; timezone: string })[])
  const lines = rows.map(moneyLine)
  const unpaid = [...new Set(lines.filter((l) => l.kind === 'unpaid').map((l) => l.name))]
  const invited = [...new Set(lines.filter((l) => l.kind === 'invited').map((l) => l.line))]
  const paid = lines.filter((l) => l.kind !== 'unpaid' && l.kind !== 'invited')
  const out: string[] = []
  if (paid.length <= 3) out.push(...paid.map((l) => l.line))
  else {
    const card = paid.filter((l) => l.kind === 'card').length
    const outside = paid.reduce((sum, l) => sum + l.outside, 0)
    if (card) out.push(fill(CANCEL_COPY.summaryCard, { n: card }))
    if (outside) out.push(fill(CANCEL_COPY.summaryOutside, { amount: formatMoney(outside) }))
  }
  out.push(...invited)
  if (unpaid.length && !paid.length && rows.length - invited.length > 1) out.push(CANCEL_COPY.noOnePaid)
  else if (unpaid.length === 1) out.push(fill(CANCEL_COPY.notPaid, { name: unpaid[0] }))
  else if (unpaid.length > 1) out.push(fill(CANCEL_COPY.notPaidSome, { names: nameList(unpaid) }))
  return out
}

export const MONEY_ROW_SQL = `b.player_name AS "playerName", u.display_name AS "payerName", u.id AS "payerId", b.pay_method AS "payMethod", b.payment_status AS "paymentStatus", b.status,
  COALESCE(b.balance_due_cents, b.price_cents) AS "priceCents", b.sent_cents AS "sentCents", b.sent_method AS "sentMethod", b.sent_at AS "sentAt", b.not_received_at AS "notReceivedAt",
  ${CARD_LEFT_SQL('b.id')} AS "cardLeftCents",
  (SELECT COALESCE(sum(p.amount_cents - p.refund_requested_cents), 0) FROM payments p WHERE p.booking_id = b.id AND p.status IN ('succeeded','partially_refunded'))::int AS "cardCents"`

export type PayerRow = MoneyRow & { payerId: string }

function toldText(rows: PayerRow[]): string {
  const payers = new Set(rows.map((r) => r.payerId))
  return payers.size === 1 ? fill(CANCEL_COPY.toldOne, { who: rows[0].payerName === rows[0].playerName ? firstName(rows[0].playerName) : rows[0].payerName }) : fill(CANCEL_COPY.toldMany, { n: rows.length })
}

export async function cancelConfirmText(db: Db, session: { id: string; title: string; startsAt: Date; timezone: string }): Promise<string> {
  const rows = await db.query<PayerRow>(
    `SELECT ${MONEY_ROW_SQL} FROM bookings b JOIN users u ON u.id = b.booked_by_user_id WHERE b.session_id = $1 AND b.status IN ${OPEN_SQL} ORDER BY b.created_at`, [session.id])
  const head = fill(CANCEL_COPY.confirm, { title: session.title, date: formatDateTime(session.startsAt, session.timezone, { hour: undefined, minute: undefined }) })
  if (!rows.length) return `${head} ${CANCEL_COPY.nobody}`
  return [head, ...moneyLines(rows), toldText(rows)].join(' ')
}

export async function rainOutConfirmText(db: Db, sessionIds: string[], dayText: string, later: boolean): Promise<string> {
  const rows = await db.query<PayerRow>(
    `SELECT ${MONEY_ROW_SQL} FROM bookings b JOIN users u ON u.id = b.booked_by_user_id JOIN sessions s ON s.id = b.session_id
     WHERE b.session_id = ANY($1) AND b.status IN ${OPEN_SQL} ORDER BY s.starts_at, b.created_at`, [sessionIds])
  const n = sessionIds.length
  const head = fill(later ? CANCEL_COPY.rainOutLater : n === 1 ? CANCEL_COPY.rainOutOne : n === 2 ? CANCEL_COPY.rainOutTwo : CANCEL_COPY.rainOutAll, { n, date: dayText })
  if (!rows.length) return `${head} ${CANCEL_COPY.nobody}`
  return [head, ...moneyLines(rows), toldText(rows)].join(' ')
}

export function removeConfirmText(r: MoneyRow): string {
  const payer = r.payerName === r.playerName ? firstName(r.playerName) : r.payerName
  const payerFirst = firstName(r.payerName)
  const sent = claimed(r)
  let money: string
  if (sent && r.paymentStatus !== 'paid_external') money = fill(CLAIMS_COPY.claimBack, { name: r.payerName, amount: formatMoney(sent), method: PAY_LABEL[r.sentMethod ?? 'venmo'] ?? 'Venmo' }).replace(/\.$/, '')
  else if (sent || r.paymentStatus === 'paid_external') money = fill(CANCEL_COPY.removeOutside, { payer: payerFirst, amount: formatMoney(sent || r.priceCents), how: HOW[r.sentMethod ?? r.payMethod ?? 'cash'] ?? 'in cash' })
  else if (r.paymentStatus === 'paid') money = fill(CANCEL_COPY.removeCard, { payer, amount: formatMoney(Math.max(r.priceCents, r.cardLeftCents ?? 0)) })
  else if (r.paymentStatus === 'credit') money = CANCEL_COPY.removePackage
  else money = CANCEL_COPY.removeNothing
  return fill(CANCEL_COPY.remove, { name: r.playerName, money, who: payer })
}
