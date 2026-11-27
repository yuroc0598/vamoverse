import { randomBytes } from 'crypto'
import { appUrl } from '../../config'
import { maybeOne, type Db } from '../../db'
import { fail } from '../../errors'
import { enqueue } from '../notifications/outbox'
import { registrationPath } from './links'
import { walkoverFor } from './draws'

const PAIRABLE = ['held', 'confirmed']

interface PairRow { id: string; eventId: string; optionId: string; playerId: string | null; playerName: string; bookedBy: string; status: string; partnerId: string | null; format: string | null; optionLabel: string; eventTitle: string; seed: number | null }

async function pairRow(t: Db, id: string): Promise<PairRow | null> {
  return maybeOne<PairRow>(t,
    `SELECT r.id, r.event_id AS "eventId", r.option_id AS "optionId", r.player_id AS "playerId", r.player_name AS "playerName", r.booked_by_user_id AS "bookedBy",
       r.status, r.partner_registration_id AS "partnerId", o.format, o.label AS "optionLabel", e.title AS "eventTitle", r.seed
     FROM event_registrations r JOIN event_options o ON o.id = r.option_id JOIN events e ON e.id = r.event_id WHERE r.id = $1 FOR UPDATE OF r`, [id])
}

const drawExists = async (t: Db, optionId: string) => Boolean(await maybeOne(t, `SELECT 1 FROM event_draws WHERE option_id = $1`, [optionId]))

export const newPartnerCode = () => randomBytes(6).toString('base64url')

export function partnerLinkFor(r: { eventId: string; optionId: string; partnerInviteCode: string | null; partnerRegistrationId: string | null; status: string }): string | null {
  if (!r.partnerInviteCode || r.partnerRegistrationId || !PAIRABLE.includes(r.status)) return null
  return `${appUrl()}/e/${r.eventId}?option=${r.optionId}&partner=${r.partnerInviteCode}`
}

export async function entryForCode(t: Db, optionId: string, code: string): Promise<string> {
  const row = await maybeOne<{ id: string; partnerId: string | null; status: string }>(t,
    `SELECT id, partner_registration_id AS "partnerId", status FROM event_registrations WHERE partner_invite_code = $1 AND option_id = $2`, [code, optionId])
  if (!row || !PAIRABLE.includes(row.status)) throw fail.badRequest('That partner link isn’t valid any more. Ask your partner for a new one, or sign up as looking for a partner.', { reason: 'partner_invalid' })
  if (row.partnerId) throw fail.conflict('Your partner already has a partner in this division.', { reason: 'partner_taken' })
  return row.id
}

export async function pairRegistrations(t: Db, aId: string, bId: string, by: 'host' | 'link'): Promise<void> {
  if (aId === bId) throw fail.badRequest('Pick two different players.', { reason: 'pair_invalid' })
  const a = await pairRow(t, aId)
  const b = await pairRow(t, bId)
  if (!a || !b) throw fail.notFound('Sign-up')
  if (a.optionId !== b.optionId || a.format !== 'doubles') throw fail.badRequest('Partners have to be in the same doubles division.', { reason: 'pair_invalid' })
  if (a.playerId && a.playerId === b.playerId) throw fail.badRequest('Pick two different players.', { reason: 'pair_invalid' })
  if (!PAIRABLE.includes(a.status) || !PAIRABLE.includes(b.status)) throw fail.conflict('Both players need a spot (not the waitlist) to pair.', { reason: 'pair_invalid' })
  if (a.partnerId || b.partnerId) throw fail.conflict('Unpair them first; one of them already has a partner.', { reason: 'partner_taken' })
  if (await drawExists(t, a.optionId)) throw fail.conflict('The draw is made, so pairs are set.', { reason: 'draw_made' })
  await t.query(`UPDATE event_registrations SET partner_registration_id = $2, looking_for_partner = false, updated_at = now() WHERE id = $1`, [a.id, b.id])
  await t.query(`UPDATE event_registrations SET partner_registration_id = $2, looking_for_partner = false, updated_at = now() WHERE id = $1`, [b.id, a.id])
  for (const [me, other] of [[a, b], [b, a]] as const) {
    if (by === 'link' && me.id === bId && me.bookedBy === other.bookedBy) continue
    await enqueue(t, { userId: me.bookedBy, kind: 'event.paired', title: `Partners: ${me.playerName} & ${other.playerName}`,
      body: `${me.eventTitle} · ${me.optionLabel}.`, link: registrationPath(me.id), dedupeKey: `event.paired:${me.id}:${other.id}` })
  }
}

export async function pairWaitingPartner(t: Db, id: string): Promise<boolean> {
  const row = await maybeOne<{ partnerId: string | null; status: string; optionId: string }>(t,
    `SELECT waiting_partner_registration_id AS "partnerId", status, option_id AS "optionId" FROM event_registrations WHERE id = $1`, [id])
  if (!row?.partnerId || !PAIRABLE.includes(row.status)) return false
  await t.query(`UPDATE event_registrations SET waiting_partner_registration_id = NULL WHERE id = $1`, [id])
  const partner = await pairRow(t, row.partnerId)
  if (!partner || partner.partnerId || !PAIRABLE.includes(partner.status) || partner.optionId !== row.optionId || await drawExists(t, row.optionId)) return false
  await pairRegistrations(t, partner.id, id, 'link')
  return true
}

export async function unpairRegistration(t: Db, id: string, opts: { notify: boolean; leaving?: boolean }): Promise<void> {
  const r = await pairRow(t, id)
  if (!r) throw fail.notFound('Sign-up')
  if (!r.partnerId) { if (!opts.leaving) throw fail.conflict('This player has no partner.', { reason: 'not_paired' }); return }
  if (await drawExists(t, r.optionId)) throw fail.conflict('The draw is made, so pairs are set.', { reason: 'draw_made' })
  const partner = (await pairRow(t, r.partnerId))!
  await t.query(`UPDATE event_registrations SET partner_registration_id = NULL, looking_for_partner = true, updated_at = now() WHERE id = ANY($1)`, [[r.id, partner.id]])
  if (opts.notify) {
    const targets = opts.leaving ? [[partner, r]] as const : [[r, partner], [partner, r]] as const
    for (const [me, other] of targets) {
      await enqueue(t, { userId: me.bookedBy, kind: 'event.paired', title: `${me.playerName} needs a new partner`,
        body: `${other.playerName} is no longer ${me.playerName}’s partner in ${me.eventTitle} · ${me.optionLabel}.`, link: registrationPath(me.id), dedupeKey: null })
    }
  }
}

export async function onEntryClosing(t: Db, id: string): Promise<void> {
  const r = await pairRow(t, id)
  if (!r || !r.format) return
  if (await drawExists(t, r.optionId)) { if (r.seed !== null) await walkoverFor(t, r.id); return }
  if (r.partnerId) await unpairRegistration(t, id, { notify: true, leaving: true })
}
