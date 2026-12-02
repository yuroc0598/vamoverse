import { z } from 'zod'
import { maybeOne, type Db } from '../../db'
import { fail } from '../../errors'
import { newId } from '../../ids'
import { personName } from '../../schemas'
import { PHONE_INVITE_COPY } from '@/lib/format'
import { normalizePhone } from '../users/accounts'
import { formatPhone } from '@/lib/phone'
import { playerWithPhone, textInvite } from '../schedule/phone-invites'
import { eitherBlocked, isBlocked } from './blocks'

const MAX_PENDING_INVITES = 2000

export const textInvitesInput = z.object({
  people: z.array(z.object({ name: personName.optional(), phone: z.string().trim().min(1).max(32) })).min(1).max(10),
})

function phoneOf(name: string | undefined, raw: string, i: number): string {
  try {
    const phone = normalizePhone(raw)
    if (phone) return phone
  } catch { }
  throw fail.badRequest(name ? PHONE_INVITE_COPY.badPhone.replace('{name}', name) : PHONE_INVITE_COPY.badPhoneNoName, { reason: 'invalid_phone', field: `people.${i}.phone` })
}

async function holdInvite(db: Db, providerId: string, name: string, phone: string): Promise<string> {
  await db.query(`INSERT INTO client_invites (id, provider_id, name, phone) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`, [newId('inv'), providerId, name, phone])
  return (await maybeOne<{ id: string }>(db, `SELECT id FROM client_invites WHERE provider_id = $1 AND phone = $2 AND status = 'pending'`, [providerId, phone]))!.id
}

export async function textInvites(db: Db, coach: { userId: string; providerId: string }, input: z.output<typeof textInvitesInput>): Promise<{ invited: number; texted: number; message: string }> {
  const people = [...new Map(input.people.map((p, i) => { const phone = phoneOf(p.name, p.phone, i); return [phone, p.name ?? formatPhone(phone)!] })).entries()]
  const pending = (await maybeOne<{ n: number }>(db, `SELECT count(*)::int AS n FROM client_invites WHERE provider_id = $1 AND status = 'pending'`, [coach.providerId]))!.n
  if (pending + people.length > MAX_PENDING_INVITES) throw fail.conflict(`You can have up to ${MAX_PENDING_INVITES} pending invites. Remove some first.`)
  let texted = 0
  for (const [phone, name] of people) {
    const account = await playerWithPhone(db, phone)
    const quiet = account ? account.userId === coach.userId || (await isBlocked(db, coach.providerId, account.userId!)) || (await eitherBlocked(db, coach.userId, account.userId!)) : false
    const inviteId = await holdInvite(db, coach.providerId, name, phone)
    if (!(await textInvite(db, inviteId, account?.userId ?? null, 'join', !quiet)).capped) texted += 1
  }
  const message = texted === people.length ? (texted === 1 ? PHONE_INVITE_COPY.sent : PHONE_INVITE_COPY.sentMany)
    : texted === 0 ? PHONE_INVITE_COPY.sentNone : PHONE_INVITE_COPY.sentSome.replace('{n}', String(texted))
  return { invited: people.length, texted, message }
}
