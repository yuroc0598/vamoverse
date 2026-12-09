import { MESSAGE_COPY } from '@/lib/format'
import { fail } from '../../errors'
import { maybeOne, tx, type Db } from '../../db'
import type { Actor } from '../users/accounts'
import { factsFor, ownDetails, shownDescription, shownPlace, shownTime, type Facts } from './group-details'
import { PAST_SQL } from './messages'

export interface GroupDetailsEdit {
  threadId: string
  time: string
  place: { name: string; note: string | null }
  description: string | null
  plan: string | null
}

type Place = NonNullable<Facts['place']>

const trimmed = (value: string | null | undefined): string | null => value?.trim() || null

const samePlace = (a: Facts['place'], b: Place): boolean => Boolean(a) && trimmed(a!.name) === b.name && trimmed(a!.note) === (b.note ?? null)

async function ownerOf(db: Db, actor: Actor, threadId: string) {
  const convo = await maybeOne<{ kind: string; providerUserId: string | null; ended: boolean; participant: boolean }>(db,
    `SELECT c.kind, pr.user_id AS "providerUserId", ${PAST_SQL()} AS ended,
       (EXISTS (SELECT 1 FROM conversation_members m WHERE m.conversation_id = c.id AND m.user_id = $2 AND m.left_at IS NULL)
        OR (c.kind = 'event' AND EXISTS (SELECT 1 FROM event_hosts h WHERE h.event_id = c.event_id AND h.user_id = $2 AND h.status = 'accepted'))) AS participant
     FROM conversations c LEFT JOIN providers pr ON pr.id = c.provider_id WHERE c.id = $1`, [threadId, actor.userId])
  if (!convo) throw fail.notFound('Conversation')
  const owner = convo.providerUserId !== null && convo.providerUserId === actor.userId
  if (!owner) throw convo.participant ? fail.forbidden() : fail.notFound('Conversation')
  if (!['offering', 'event', 'group'].includes(convo.kind)) throw fail.badRequest(MESSAGE_COPY.onlyGroups)
  if (convo.ended) throw fail.forbidden('This group has ended.', { reason: 'group_ended' })
  return convo.kind as 'offering' | 'event' | 'group'
}

export async function updateGroupDetails(actor: Actor, input: GroupDetailsEdit): Promise<{ changed: boolean }> {
  return tx(async (t) => {
    const kind = await ownerOf(t, actor, input.threadId)
    const facts = await factsFor(t, kind, input.threadId)
    const own = await ownDetails(t, input.threadId, true)
    let timeText = own?.timeText ?? null
    let placeName = own?.placeName ?? null
    let placeNote = own?.placeNote ?? null
    let description = own?.description ?? null
    let plan = own?.plan ?? null
    let changed = false
    if (input.time !== trimmed(shownTime(own, facts))) {
      timeText = input.time === trimmed(facts.time) ? null : input.time
      changed = true
    }
    if (!samePlace(shownPlace(own, facts), input.place)) {
      const derived = samePlace(facts.place, input.place)
      placeName = derived ? null : input.place.name
      placeNote = derived ? null : input.place.note
      changed = true
    }
    if (input.description !== trimmed(shownDescription(own, facts))) {
      description = input.description === null ? (facts.description === null ? null : '') : input.description === trimmed(facts.description) ? null : input.description
      changed = true
    }
    if (input.plan !== trimmed(own?.plan)) {
      plan = input.plan
      changed = true
    }
    if (!changed) return { changed: false }
    await t.query(
      `INSERT INTO chat_group_details (conversation_id, time_text, place_name, place_note, description, plan, updated_at) VALUES ($1, $2, $3, $4, $5, $6, now())
       ON CONFLICT (conversation_id) DO UPDATE SET time_text = EXCLUDED.time_text, place_name = EXCLUDED.place_name, place_note = EXCLUDED.place_note,
         description = EXCLUDED.description, plan = EXCLUDED.plan, updated_at = now()`,
      [input.threadId, timeText, placeName, placeNote, description, plan])
    return { changed: true }
  })
}
