import { beforeEach, describe, expect, it } from 'vitest'
import { addDays, todayIn, weekdayOf } from '@/lib/time'
import { db, tx } from '@/server/db'
import { newId } from '@/server/ids'
import { resetDb } from '../helpers/db'
import { ACCESS_CHECKED, FINAL_CHECK, interleave } from '../helpers/interleave'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import { announcementsPage, groupDetails, groupRecords, pinsPage } from '@/server/modules/messaging/group-details'
import type { Actor } from '@/server/modules/users/accounts'

beforeEach(resetDb)

const addKid = (parent: Actor, name: string) =>
  as(parent)('family.addJunior', { displayName: name, birthDate: '2014-03-03', guardianConsent: true, level: { tier: 'green_ball' } })

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await verifySafety(coach)
  const [maya, sam, olive, dana, stranger] = await Promise.all([makeUser('Maya Chen'), makeUser('Sam Okafor'), makeUser('Olive Quinn'), makeUser('Dana Cruz'), makeUser('Rae Outsider')])
  const kid = await addKid(dana, 'Leo Cruz')
  const series = await makeSeries(coach, {
    title: 'Clinic', audience: 'all', capacity: 10, description: 'Drills and points', locationName: 'Fremont Courts', locationNote: 'Park by gate B',
    repeatWeekdays: [weekdayOf(addDays(todayIn('America/Los_Angeles'), 2))], endDate: addDays(todayIn('America/Los_Angeles'), 30), startTime: '18:00',
  })
  for (const who of [maya, sam, olive]) await as(who)('bookings.create', { sessionId: series.sessionIds[0] })
  await as(dana)('bookings.create', { sessionId: series.sessionIds[0], playerIds: [kid.id] })
  const { threadId } = await as(coach)('messages.start', { sessionId: series.sessionIds[0] })
  await as(sam)('messages.setShowName', { threadId, show: true })
  const send = async (who: Actor, body: string) => {
    await as(who)('messages.send', { threadId, body })
    return (await db.query<{ id: string }>(`SELECT id FROM messages WHERE conversation_id = $1 AND body = $2 ORDER BY created_at DESC LIMIT 1`, [threadId, body]))[0].id
  }
  return { coach, maya, sam, olive, dana, kid, stranger, series, threadId, send }
}

type W = Awaited<ReturnType<typeof world>>
const details = (who: Actor, threadId: string) => as(who)('messages.groupDetails', { threadId })

describe('messages.groupDetails: facts from authorized sources', () => {
  it('returns title, weekly time, place and the published description to members and the coach, with plan null and photos unavailable', async () => {
    const w = await world()
    for (const viewer of [w.coach, w.maya, w.dana]) {
      const d = await details(viewer, w.threadId)
      expect(d).toMatchObject({ threadId: w.threadId, kind: 'offering', title: expect.stringMatching(/^Clinic · /), ended: false, description: 'Drills and points', plan: null, unavailable: ['photos'] })
      expect(d.time).toMatch(/\d{1,2}(:\d{2})? (AM|PM)$/)
      expect(d.place).toEqual({ name: 'Fremont Courts', note: 'Park by gate B' })
    }
    expect((await details(w.coach, w.threadId)).can).toEqual({ edit: true, announce: true, pin: true })
    expect((await details(w.maya, w.threadId)).can).toEqual({ edit: false, announce: false, pin: false })
  })

  it('uses a one-off session date instead of assuming a recurrence', async () => {
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    const maya = await makeUser('Maya Chen')
    const one = await makeSeries(coach, { title: 'One-off clinic', audience: 'all', capacity: 4, startTime: '09:00', locationName: 'Court 2' })
    await as(maya)('bookings.create', { sessionId: one.sessionIds[0] })
    const { threadId } = await as(coach)('messages.start', { offeringId: one.offering.id })
    const d = await details(maya, threadId)
    expect(d.time).toMatch(/9:00 AM/)
    expect(d.time).not.toMatch(/\//)
    expect(d.place).toEqual({ name: 'Court 2', note: null })
  })

  it('does not assume a weekly recurrence for a series that repeats every second week', async () => {
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    const maya = await makeUser('Maya Chen')
    const biweekly = await makeSeries(coach, { title: 'Biweekly', audience: 'all', capacity: 4, startTime: '09:00', repeatWeekdays: [weekdayOf(addDays(todayIn('America/Los_Angeles'), 2))], repeatEveryWeeks: 2, endDate: addDays(todayIn('America/Los_Angeles'), 40) })
    await as(maya)('bookings.create', { sessionId: biweekly.sessionIds[0] })
    const { threadId } = await as(coach)('messages.start', { sessionId: biweekly.sessionIds[0] })
    const d = await details(maya, threadId)
    expect(d.time).toMatch(/9:00 AM/)
    expect(d.time).not.toMatch(/\//)
    expect(d.time).toMatch(/[A-Z][a-z]{2} \d{1,2}/)
  })

  it('event group: date range, event place and description, and never the court’s internal notes', async () => {
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    const maya = await makeUser('Maya Chen')
    const start = addDays(todayIn('America/Los_Angeles'), 14)
    const created = await as(coach)('events.create', {
      title: 'Camp', audience: 'adults', methods: [], capacity: 10, description: 'A week of drills', locationName: 'Own location', locationNote: 'Meet at the pro shop',
      schedule: { startDate: start, endDate: addDays(start, 2), startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Whole week', priceCents: 0 }], waiverBody: null,
    } as never)
    await as(coach)('events.publish', { eventId: created.event.id })
    const courtId = newId('crt')
    await db.query(`INSERT INTO courts (id, provider_id, name, notes) VALUES ($1, $2, 'Bay Courts', 'Gate code 4455')`, [courtId, coach.providerId])
    await db.query(`UPDATE events SET court_id = $2 WHERE id = $1`, [created.event.id, courtId])
    const optionId = (await as(coach)('events.get', { eventId: created.event.id })).options[0].id
    await as(maya)('events.register', { eventId: created.event.id, optionId, playerId: maya.playerId, photoConsent: true, waiver: null } as never)
    const { threadId } = await as(coach)('messages.start', { eventId: created.event.id })
    const d = await details(maya, threadId)
    expect(d).toMatchObject({ kind: 'event', description: 'A week of drills', place: { name: 'Bay Courts', note: 'Meet at the pro shop' } })
    expect(d.time).toMatch(/–|-/)
    expect(JSON.stringify(d)).not.toContain('Gate code')
  })

  it('student group: no time, place or published description exists, so they are null', async () => {
    const w = await world()
    const { threadId } = await as(w.coach)('groups.create', { name: 'Drill crew', playerIds: [w.maya.playerId!] })
    const d = await details(w.maya, threadId)
    expect(d).toMatchObject({ kind: 'group', title: 'Drill crew', time: null, place: null, description: null, plan: null })
  })

  it('the coach’s own description and plan win over the published description and never change it', async () => {
    const w = await world()
    await db.query(`INSERT INTO chat_group_details (conversation_id, plan, description) VALUES ($1, 'Serve first, then points', 'Group notes')`, [w.threadId])
    const d = await details(w.maya, w.threadId)
    expect(d).toMatchObject({ plan: 'Serve first, then points', description: 'Group notes' })
    expect((await db.query<{ description: string }>(`SELECT description FROM offerings WHERE id = $1`, [w.series.offering.id]))[0].description).toBe('Drills and points')
  })
})

describe('messages.groupDetails: authorization', () => {
  it('refuses non-members, left and blocked viewers, 1:1 chats, and never mixes threads', async () => {
    const w = await world()
    await expect(details(w.stranger, w.threadId)).rejects.toMatchObject({ code: 'not_found' })
    const direct = (await as(w.maya)('messages.start', { providerId: w.coach.providerId })).threadId
    await expect(details(w.maya, direct)).rejects.toMatchObject({ code: 'bad_request' })
    await expect(details(w.maya, 'cnv_missing')).rejects.toMatchObject({ code: 'not_found' })

    await db.query(`UPDATE conversation_members SET left_at = now() WHERE conversation_id = $1 AND user_id = $2`, [w.threadId, w.sam.userId])
    await db.query(`DELETE FROM clients WHERE player_id = $1`, [w.sam.playerId])
    await db.query(`UPDATE bookings SET status = 'cancelled' WHERE booked_by_user_id = $1`, [w.sam.userId])
    await expect(details(w.sam, w.threadId)).rejects.toMatchObject({ code: 'not_found' })

    await db.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)`, [w.coach.providerId, w.olive.userId])
    await expect(details(w.olive, w.threadId)).rejects.toMatchObject({ code: 'not_found' })

    const other = await makeSeries(w.coach, { title: 'Other', audience: 'all', capacity: 4, startTime: '07:00', description: 'Other group' })
    await as(w.maya)('bookings.create', { sessionId: other.sessionIds[0] })
    const otherThread = (await as(w.coach)('messages.start', { offeringId: other.offering.id })).threadId
    expect((await details(w.maya, otherThread)).title).toBe('Other')
    expect((await details(w.maya, otherThread)).description).toBe('Other group')
  })

  it('an accepted event co-host is not the coach: no edit, announce or pin, and no provider-only data', async () => {
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    const [maya, nina] = await Promise.all([makeUser('Maya Chen'), makeUser('Nina Park')])
    const start = addDays(todayIn('America/Los_Angeles'), 14)
    const created = await as(coach)('events.create', {
      title: 'Camp', audience: 'adults', methods: [], capacity: 10,
      schedule: { startDate: start, endDate: addDays(start, 2), startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Whole week', priceCents: 0 }], waiverBody: null,
    } as never)
    await as(coach)('events.publish', { eventId: created.event.id })
    const optionId = (await as(coach)('events.get', { eventId: created.event.id })).options[0].id
    await as(maya)('events.register', { eventId: created.event.id, optionId, playerId: maya.playerId, photoConsent: true, waiver: null } as never)
    await db.query(`INSERT INTO event_hosts (id, event_id, user_id, role, status) VALUES ($1, $2, $3, 'cohost', 'accepted')`, [newId('eho'), created.event.id, nina.userId])
    const { threadId } = await as(coach)('messages.start', { eventId: created.event.id })
    const asNina = await details(nina, threadId)
    expect(asNina.can).toEqual({ edit: false, announce: false, pin: false })
    expect((await details(coach, threadId)).can).toEqual({ edit: true, announce: true, pin: true })
  })

  it('an ended group stays readable with edit, announce and pin switched off, and mute does not change the read', async () => {
    const w = await world()
    await as(w.maya)('messages.mute', { threadId: w.threadId, muted: true })
    expect((await details(w.maya, w.threadId)).title).toMatch(/^Clinic · /)
    await db.query(`UPDATE sessions SET status = 'cancelled' WHERE offering_id = $1`, [w.series.offering.id])
    await db.query(`UPDATE clients SET status = 'active'`)
    const d = await details(w.coach, w.threadId)
    expect(d.ended).toBe(true)
    expect(d.can).toEqual({ edit: false, announce: false, pin: false })
  })
})


describe('messages.groupDetails: held and bounded parts', () => {
  it('projects only viewer-safe member display fields: no child players, no handles, for the coach, members, the parent and an event co-host', async () => {
    const w = await world()
    const safe = ['coach', 'label', 'me', 'photoUrl', 'profile', 'shownAs', 'tap']
    for (const viewer of [w.coach, w.maya, w.sam, w.olive, w.dana]) {
      const d = await details(viewer, w.threadId)
      for (const member of d.members) expect(Object.keys(member).sort()).toEqual(safe)
      const text = JSON.stringify(d.members)
      const students = d.members.flatMap((m) => {
        const tap = m.tap as { kind?: string; playerId?: string } | null
        return tap?.kind === 'student' && tap.playerId ? [tap.playerId] : []
      })
      if (viewer === w.coach) {
        let scrubbed = text
        for (const id of new Set(students)) scrubbed = scrubbed.split(id).join('')
        expect(scrubbed).not.toContain(w.kid.id)
      } else {
        expect(students).toEqual([])
        expect(text).not.toContain(w.kid.id)
      }
      expect(text).not.toContain(w.dana.username)
      expect(text).not.toContain(w.sam.username)
    }
    const coach = await makeProvider('Camp Coach')
    await verifySafety(coach)
    const nina = await makeUser('Nina Park')
    const parent = await makeUser('Pia Ray')
    const camper = await addKid(parent, 'Ivy Ray')
    const start = addDays(todayIn('America/Los_Angeles'), 14)
    const created = await as(coach)('events.create', {
      title: 'Junior Camp', audience: 'juniors', methods: [], capacity: 10,
      schedule: { startDate: start, endDate: addDays(start, 2), startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Whole week', priceCents: 0 }], waiverBody: null,
    } as never)
    await as(coach)('events.publish', { eventId: created.event.id })
    const optionId = (await as(coach)('events.get', { eventId: created.event.id })).options[0].id
    await as(parent)('events.register', { eventId: created.event.id, optionId, playerId: camper.id, photoConsent: true, waiver: null } as never)
    await db.query(`INSERT INTO event_hosts (id, event_id, user_id, role, status) VALUES ($1, $2, $3, 'cohost', 'accepted')`, [newId('eho'), created.event.id, nina.userId])
    const { threadId } = await as(coach)('messages.start', { eventId: created.event.id })
    for (const viewer of [coach, nina, parent]) {
      const d = await details(viewer, threadId)
      for (const member of d.members) expect(Object.keys(member).sort()).toEqual(safe)
      const students = d.members.flatMap((m) => {
        const tap = m.tap as { kind?: string; playerId?: string } | null
        return tap?.kind === 'student' && tap.playerId ? [tap.playerId] : []
      })
      let text = JSON.stringify(d)
      if (viewer === coach) {
        for (const id of new Set(students)) text = text.split(id).join('')
      } else {
        expect(students).toEqual([])
      }
      expect(text).not.toContain(camper.id)
      expect(text).not.toContain('Ivy')
    }
    expect((await as(coach)('messages.members', { threadId })).members.find((m) => m.label === 'Pia Ray')?.players?.map((p) => p.playerId)).toEqual([camper.id])
  })

  it('bounds the member list at 100 and says so, while the count stays exact', async () => {
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    const start = addDays(todayIn('America/Los_Angeles'), 14)
    const created = await as(coach)('events.create', {
      title: 'Big camp', audience: 'adults', methods: [], capacity: 120,
      schedule: { startDate: start, endDate: addDays(start, 2), startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Whole week', priceCents: 0 }], waiverBody: null,
    } as never)
    await as(coach)('events.publish', { eventId: created.event.id })
    const optionId = (await as(coach)('events.get', { eventId: created.event.id })).options[0].id
    for (let i = 0; i < 101; i++) {
      const who = await makeUser(`Player ${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26))}`)
      await as(who)('events.register', { eventId: created.event.id, optionId, playerId: who.playerId, photoConsent: true, waiver: null } as never)
    }
    const { threadId } = await as(coach)('messages.start', { eventId: created.event.id })
    const d = await details(coach, threadId)
    expect(d.members).toHaveLength(100)
    expect(d.membersTruncated).toBe(true)
    expect(d.memberCount).toBe(101)
    expect(d.members[0]).toMatchObject({ coach: true })
  }, 120000)
})

const announce = async (w: { threadId: string }, author: Actor, body: string, at = 'now()', sourceId: string | null = null) => {
  const id = newId('gan')
  const messageId = sourceId ?? newId('msg')
  if (!sourceId) await db.query(`INSERT INTO messages (id, conversation_id, sender_user_id, body, created_at) VALUES ($1, $2, $3, $4, ${at})`, [messageId, w.threadId, author.userId, body])
  await db.query(`INSERT INTO chat_group_announcements (id, conversation_id, author_user_id, body, message_id, created_at) SELECT $1, $3, sender_user_id, body, id, created_at FROM messages WHERE id = $2`, [id, messageId, w.threadId])
  return id
}
const pinRecord = async (w: { threadId: string }, source: { announcementId?: string; messageId?: string }, pinner: Actor, at = 'now()') => {
  const id = newId('gpn')
  if (source.announcementId) {
    await db.query(`INSERT INTO chat_group_pins (id, conversation_id, kind, announcement_id, body, author_user_id, origin_at, pinned_by_user_id, pinned_at) SELECT $1, $4, 'announcement', id, body, author_user_id, created_at, $3, ${at} FROM chat_group_announcements WHERE id = $2`, [id, source.announcementId, pinner.userId, w.threadId])
  } else {
    await db.query(`INSERT INTO chat_group_pins (id, conversation_id, kind, message_id, body, author_user_id, origin_at, pinned_by_user_id, pinned_at) SELECT $1, $4, 'message', id, body, sender_user_id, created_at, $3, ${at} FROM messages WHERE id = $2`, [id, source.messageId, pinner.userId, w.threadId])
  }
  return id
}
const records = (who: Actor, threadId: string, which: 'pins' | 'announcements', extra: Record<string, unknown> = {}) => as(who)('messages.groupRecords', { threadId, which, ...extra } as never)

describe('group records: announcements and pins', () => {
  it('lets any current member read all announcements and pinned items on their own, with a jump target only for a loadable source and viewer-safe authors', async () => {
    const w = await world()
    const a1 = await announce(w, w.coach, 'Bring water', `now() - interval '3 hours'`)
    await announce(w, w.coach, 'Court change', `now() - interval '2 hours'`)
    await pinRecord(w, { announcementId: a1 }, w.coach, `now() - interval '2 hours'`)
    const ordinary = await w.send(w.olive, 'Olive question')
    await pinRecord(w, { messageId: ordinary }, w.coach, `now() - interval '1 hour'`)
    for (const viewer of [w.maya, w.sam, w.dana, w.coach]) {
      const d = await details(viewer, w.threadId)
      expect(d.pins.items.map((p) => [p.text, p.label])).toEqual([['Olive question', 'Pinned message'], ['Bring water', 'Announcement']])
      expect(d.announcements.items.map((a) => [a.text, a.pinned])).toEqual([['Court change', false], ['Bring water', true]])
      const sources = new Map((await db.query<{ id: string; body: string }>(`SELECT id, body FROM messages WHERE conversation_id = $1 AND kind = 'text'`, [w.threadId])).map((m) => [m.body, m.id]))
      for (const item of [...d.pins.items, ...d.announcements.items]) expect(item.jump).toEqual(sources.has(item.text) ? { messageId: sources.get(item.text) } : null)
      expect(d.pins.items.find((p) => p.text === 'Olive question')!.jump).toEqual({ messageId: ordinary })
      expect(d.pins.next).toBeNull()
    }
    const asMaya = await details(w.maya, w.threadId)
    expect(asMaya.pins.items[0].author).toMatchObject({ shownAs: 'alias', photoUrl: null, coach: false })
    expect(asMaya.pins.items[0].author.label).not.toBe('Olive Quinn')
    expect(asMaya.pins.items[1].author).toMatchObject({ label: 'Alex Rivera', coach: true, shownAs: 'real' })
    expect((await details(w.coach, w.threadId)).pins.items[0].author).toMatchObject({ label: 'Olive Quinn', shownAs: 'real' })
  })

  it('late join and rejoin both read every record, including records older than their membership', async () => {
    const w = await world()
    await announce(w, w.coach, 'Before anyone joined', `now() - interval '30 days'`)
    const late = await makeUser('Late Joiner')
    await as(late)('bookings.create', { sessionId: w.series.sessionIds[0] })
    const lateRead = await records(late, w.threadId, 'announcements')
    expect(lateRead.items.map((i) => i.text)).toEqual(['Before anyone joined'])

    await db.query(`UPDATE bookings SET status = 'cancelled' WHERE booked_by_user_id = $1`, [late.userId])
    await db.query(`UPDATE clients SET status = 'archived' WHERE player_id = $1`, [late.playerId])
    await expect(records(late, w.threadId, 'announcements')).rejects.toMatchObject({ code: 'not_found' })
    await announce(w, w.coach, 'While away', `now() - interval '1 minute'`)
    await as(late)('bookings.create', { sessionId: w.series.sessionIds[0] })
    expect((await records(late, w.threadId, 'announcements')).items.map((i) => i.text)).toEqual(['While away', 'Before anyone joined'])
  })

  it('denies left, removed, blocked and unrelated viewers, and fails closed for a cancelled group’s former member', async () => {
    const w = await world()
    await announce(w, w.coach, 'Members only')
    const other = await makeProvider('Pat Lee Coaching')
    await expect(records(w.stranger, w.threadId, 'pins')).rejects.toMatchObject({ code: 'not_found' })
    await expect(records(other, w.threadId, 'announcements')).rejects.toMatchObject({ code: 'not_found' })
    await expect(details(w.stranger, w.threadId)).rejects.toMatchObject({ code: 'not_found' })

    await db.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)`, [w.coach.providerId, w.olive.userId])
    await expect(records(w.olive, w.threadId, 'announcements')).rejects.toMatchObject({ code: 'not_found' })
    await expect(details(w.olive, w.threadId)).rejects.toMatchObject({ code: 'not_found' })

    await db.query(`UPDATE sessions SET status = 'cancelled' WHERE offering_id = $1`, [w.series.offering.id])
    await db.query(`UPDATE clients SET status = 'archived' WHERE player_id = $1`, [w.sam.playerId])
    await expect(records(w.sam, w.threadId, 'announcements')).rejects.toMatchObject({ code: 'not_found' })
    await expect(details(w.sam, w.threadId)).rejects.toMatchObject({ code: 'not_found' })
  })

  it('never mixes threads and never reads from messages: a record keeps its saved text, other messages never appear', async () => {
    const w = await world()
    const original = await w.send(w.coach, 'Original coach text')
    await announce(w, w.coach, 'Saved announcement text', 'now()', original)
    await pinRecord(w, { messageId: original }, w.coach)
    await w.send(w.maya, 'Neighbouring private chatter')
    await db.query(`UPDATE messages SET body = 'Edited later' WHERE id = $1`, [original])
    const d = await details(w.maya, w.threadId)
    expect(d.pins.items.map((p) => p.text)).toEqual(['Original coach text'])
    expect(JSON.stringify(d)).not.toContain('Neighbouring private chatter')
    expect(JSON.stringify(d)).not.toContain('Edited later')
    await db.query(`DELETE FROM messages WHERE id = $1`, [original])
    const after = await details(w.maya, w.threadId)
    expect(after.pins.items).toEqual([])
    expect(after.announcements.items).toEqual([])

    const other = await makeSeries(w.coach, { title: 'Other', audience: 'all', capacity: 4, startTime: '07:00' })
    await as(w.maya)('bookings.create', { sessionId: other.sessionIds[0] })
    const otherThread = (await as(w.coach)('messages.start', { offeringId: other.offering.id })).threadId
    expect((await records(w.maya, otherThread, 'announcements')).items).toEqual([])
    expect((await details(w.maya, otherThread)).pins.items).toEqual([])
  })

  it('shows a former member’s record under an alias to members and event co-hosts, and by name only to the coach', async () => {
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    const [maya, olive, nina] = await Promise.all([makeUser('Maya Chen'), makeUser('Olive Quinn'), makeUser('Nina Park')])
    const start = addDays(todayIn('America/Los_Angeles'), 14)
    const created = await as(coach)('events.create', {
      title: 'Camp', audience: 'adults', methods: [], capacity: 10,
      schedule: { startDate: start, endDate: addDays(start, 2), startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Whole week', priceCents: 0 }], waiverBody: null,
    } as never)
    await as(coach)('events.publish', { eventId: created.event.id })
    const optionId = (await as(coach)('events.get', { eventId: created.event.id })).options[0].id
    for (const who of [maya, olive]) await as(who)('events.register', { eventId: created.event.id, optionId, playerId: who.playerId, photoConsent: true, waiver: null } as never)
    await db.query(`INSERT INTO event_hosts (id, event_id, user_id, role, status) VALUES ($1, $2, $3, 'cohost', 'accepted')`, [newId('eho'), created.event.id, nina.userId])
    const { threadId } = await as(coach)('messages.start', { eventId: created.event.id })
    const w = { threadId }
    await as(olive)('messages.setShowName', { threadId, show: true })
    const mine = await announce(w, olive, 'From a member')
    await pinRecord(w, { announcementId: mine }, olive)
    expect((await records(maya, threadId, 'announcements')).items[0].author).toMatchObject({ label: 'Olive Quinn', shownAs: 'real' })
    await db.query(`UPDATE event_registrations SET status = 'cancelled' WHERE booked_by_user_id = $1`, [olive.userId])
    await expect(details(olive, threadId)).rejects.toMatchObject({ code: 'not_found' })
    expect((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM conversation_members WHERE conversation_id = $1 AND user_id = $2 AND left_at IS NOT NULL`, [threadId, olive.userId]))[0].n).toBe(1)
    for (const viewer of [maya, nina]) {
      for (const which of ['announcements', 'pins'] as const) {
        const item = (await records(viewer, threadId, which)).items[0]
        expect(item.author.label).not.toBe('Olive Quinn')
        expect(item.author).toMatchObject({ photoUrl: null, shownAs: 'alias' })
      }
      expect(JSON.stringify(await details(viewer, threadId))).not.toContain(olive.userId)
    }
    expect((await records(coach, threadId, 'announcements')).items[0].author).toMatchObject({ label: 'Olive Quinn', shownAs: 'real' })
  })

  it('applies deny precedence at the data read itself, not only at the earlier membership check', async () => {
    const w = await world()
    const a = await announce(w, w.coach, 'Members only')
    await pinRecord(w, { announcementId: a }, w.coach)
    const viewer = (actor: Actor) => ({ actor, viewerHost: false, owner: false })
    expect((await announcementsPage(db, w.threadId, viewer(w.maya), null, 20)).items).toHaveLength(1)
    expect((await pinsPage(db, w.threadId, viewer(w.maya), null, 20)).items).toHaveLength(1)
    expect((await announcementsPage(db, w.threadId, viewer(w.stranger), null, 20)).items).toEqual([])
    expect((await pinsPage(db, w.threadId, viewer(w.stranger), null, 20)).items).toEqual([])
    await db.query(`UPDATE conversation_members SET left_at = now() WHERE conversation_id = $1 AND user_id = $2`, [w.threadId, w.maya.userId])
    expect((await announcementsPage(db, w.threadId, viewer(w.maya), null, 20)).items).toEqual([])
    expect((await pinsPage(db, w.threadId, viewer(w.maya), null, 20)).items).toEqual([])
    await db.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)`, [w.coach.providerId, w.sam.userId])
    expect((await announcementsPage(db, w.threadId, viewer(w.sam), null, 20)).items).toEqual([])
    expect((await pinsPage(db, w.threadId, viewer(w.sam), null, 20)).items).toEqual([])
    expect((await announcementsPage(db, w.threadId, { actor: w.coach, viewerHost: true, owner: true }, null, 20)).items).toHaveLength(1)
  })

  it('pages with a keyset cursor without dropping or repeating anything and rejects bad cursors and sizes', async () => {
    const w = await world()
    for (let i = 0; i < 45; i++) await announce(w, w.coach, `Note ${String(i).padStart(2, '0')}`, `now() - interval '${45 - i} minutes'`)
    const first = await records(w.maya, w.threadId, 'announcements')
    expect(first.items).toHaveLength(20)
    expect(first.next).toMatch(/~gan_/)
    const seen = first.items.map((i) => i.text)
    let cursor = first.next
    while (cursor) {
      const page = await records(w.maya, w.threadId, 'announcements', { after: cursor, limit: 20 })
      seen.push(...page.items.map((i) => i.text))
      cursor = page.next
    }
    expect(seen).toHaveLength(45)
    expect(new Set(seen).size).toBe(45)
    expect(seen).toEqual([...seen].sort().reverse())
    expect((await details(w.maya, w.threadId)).announcements.next).toBe(first.next)
    await expect(records(w.maya, w.threadId, 'announcements', { after: 'junk' })).rejects.toMatchObject({ code: 'bad_request' })
    await expect(records(w.maya, w.threadId, 'announcements', { limit: 51 })).rejects.toThrow()
    await expect(records(w.maya, w.threadId, 'announcements', { limit: 0 })).rejects.toThrow()
    const pinned = await announce(w, w.coach, 'Pinned one')
    for (let i = 0; i < 25; i++) await pinRecord(w, { messageId: await w.send(w.coach, `Msg ${i}`) }, w.coach, `now() - interval '${i} seconds'`)
    await pinRecord(w, { announcementId: pinned }, w.coach, `now() + interval '1 minute'`)
    const pins = await records(w.maya, w.threadId, 'pins', { limit: 10 })
    expect(pins.items[0].text).toBe('Pinned one')
    const all = [...pins.items]
    let next = pins.next
    while (next) { const page = await records(w.maya, w.threadId, 'pins', { after: next, limit: 10 }); all.push(...page.items); next = page.next }
    expect(all).toHaveLength(26)
  })

  it('unpin deletes the pin record and its copied body, while the announcement and the source message stay', async () => {
    const w = await world()
    const a = await announce(w, w.coach, 'Keep me')
    const pin = await pinRecord(w, { announcementId: a }, w.coach)
    const pinnedMessage = await w.send(w.maya, 'Pinned member text')
    const memberPin = await pinRecord(w, { messageId: pinnedMessage }, w.coach)
    expect((await details(w.maya, w.threadId)).pins.items).toHaveLength(2)
    await db.query(`DELETE FROM chat_group_pins WHERE id = $1`, [pin])
    await db.query(`DELETE FROM chat_group_pins WHERE id = $1`, [memberPin])
    const d = await details(w.maya, w.threadId)
    expect(d.pins.items).toEqual([])
    expect(d.announcements.items.map((i) => [i.text, i.pinned])).toEqual([['Keep me', false]])
    expect(await db.query(`SELECT 1 FROM chat_group_pins WHERE body IN ('Keep me', 'Pinned member text')`)).toEqual([])
    expect((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM messages WHERE body IN ('Keep me', 'Pinned member text')`))[0].n).toBe(2)
    await pinRecord(w, { announcementId: a }, w.coach)
    expect((await details(w.maya, w.threadId)).announcements.items[0].pinned).toBe(true)
  })

  it('does not change previews, mute behavior or readability of ended groups', async () => {
    const w = await world()
    const message = await w.send(w.coach, 'Hello group')
    const before = JSON.stringify(await as(w.maya)('messages.threads', {}))
    const a = await announce(w, w.coach, 'Hello group', 'now()', message)
    await pinRecord(w, { announcementId: a }, w.coach)
    expect(JSON.stringify(await as(w.maya)('messages.threads', {}))).toBe(before)
    await as(w.maya)('messages.mute', { threadId: w.threadId, muted: true })
    expect((await details(w.maya, w.threadId)).announcements.items).toHaveLength(1)
    await db.query(`UPDATE sessions SET status = 'cancelled' WHERE offering_id = $1`, [w.series.offering.id])
    await db.query(`UPDATE clients SET status = 'active'`)
    const d = await details(w.coach, w.threadId)
    expect(d.ended).toBe(true)
    expect(d.announcements.items).toHaveLength(1)
    expect(d.can).toEqual({ edit: false, announce: false, pin: false })
  })
})

describe('group details: access revoked while the response is being built', () => {
  const revokers = {
    left: (w: W) => () => db.query(`UPDATE conversation_members SET left_at = now() WHERE conversation_id = $1 AND user_id = $2`, [w.threadId, w.maya.userId]).then(() => undefined),
    blocked: (w: W) => () => db.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)`, [w.coach.providerId, w.maya.userId]).then(() => undefined),
  }
  const wrapped = (step: 'afterAccess' | 'beforeFinalCheck', run: () => Promise<void>) =>
    interleave(db, step === 'afterAccess' ? { after: [[ACCESS_CHECKED, run]] } : { before: [[FINAL_CHECK, run]] })

  it('discards the whole Details response with the usual not_found when access is revoked after the first check or before the last statement', async () => {
    for (const [name, revoke] of Object.entries(revokers)) {
      for (const step of ['afterAccess', 'beforeFinalCheck'] as const) {
        const w = await world()
        await announce(w, w.coach, `Secret ${name} ${step}`)
        await expect(groupDetails(wrapped(step, revoke(w)), w.maya, w.threadId)).rejects.toMatchObject({ code: 'not_found' })
        await resetDb()
      }
    }
  })

  it('does the same for a record page, and an unrevoked read still returns everything', async () => {
    for (const [, revoke] of Object.entries(revokers)) {
      for (const step of ['afterAccess', 'beforeFinalCheck'] as const) {
        const w = await world()
        await announce(w, w.coach, 'Members only')
        await expect(groupRecords(wrapped(step, revoke(w)), w.maya, w.threadId, 'announcements', null, 20)).rejects.toMatchObject({ code: 'not_found' })
        await resetDb()
      }
    }
    const w = await world()
    await announce(w, w.coach, 'Members only')
    const seen: string[] = []
    const probe = interleave(db, { after: [[ACCESS_CHECKED, async () => { seen.push('access') }]], before: [[FINAL_CHECK, async () => { seen.push('final') }]] })
    const d = await groupDetails(probe, w.maya, w.threadId)
    expect(seen).toEqual(['access', 'final'])
    expect(d.title).toMatch(/^Clinic · /)
    expect(d.announcements.items).toHaveLength(1)
  })

  it('keeps the owner readable when only a block row exists for someone else, and never reads for a viewer outside the thread', async () => {
    const w = await world()
    await db.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)`, [w.coach.providerId, w.sam.userId])
    await expect(groupDetails(db, w.coach, w.threadId)).resolves.toMatchObject({ title: expect.stringMatching(/^Clinic · /) })
    await expect(groupDetails(db, w.stranger, w.threadId)).rejects.toMatchObject({ code: 'not_found' })
  })
})

describe('group records: schema guards', () => {
  it('rejects cross-conversation sources, wrong source kinds, copies that do not match their source, and edits', async () => {
    const w = await world()
    const coach2 = await makeProvider('Pat Lee Coaching')
    await verifySafety(coach2)
    const theirs = await makeSeries(coach2, { title: 'Theirs', audience: 'all', capacity: 4, startTime: '07:00' })
    const fan = await makeUser('Fan One')
    await as(fan)('bookings.create', { sessionId: theirs.sessionIds[0] })
    const theirThread = (await as(coach2)('messages.start', { offeringId: theirs.offering.id })).threadId
    const theirMessage = (await db.query<{ id: string }>(`INSERT INTO messages (id, conversation_id, sender_user_id, body) VALUES ($1, $2, $3, 'their text') RETURNING id`, [newId('msg'), theirThread, coach2.userId]))[0].id
    const mine = await announce(w, w.coach, 'Mine')
    await expect(announce(w, w.coach, 'their text', 'now()', theirMessage)).rejects.toThrow(/same conversation/)
    await expect(pinRecord(w, { messageId: theirMessage }, w.coach)).rejects.toThrow(/same conversation/)
    const theirAnnouncement = await announce({ threadId: theirThread }, coach2, 'Theirs')
    await expect(pinRecord(w, { announcementId: theirAnnouncement }, w.coach)).rejects.toThrow(/same conversation/)
    const system = newId('msg')
    await db.query(`INSERT INTO messages (id, conversation_id, body, kind, system_kind) VALUES ($1, $2, 'sys', 'system', 'joined')`, [system, w.threadId])
    await expect(announce(w, w.coach, 'sys', 'now()', system)).rejects.toThrow()
    await expect(pinRecord(w, { messageId: system }, w.coach)).rejects.toThrow(/same conversation/)
    await expect(db.query(`INSERT INTO chat_group_pins (id, conversation_id, kind, body, author_user_id, origin_at, pinned_by_user_id) VALUES ($1, $2, 'message', 'x', $3, now(), $3)`, [newId('gpn'), w.threadId, w.coach.userId])).rejects.toThrow()
    await expect(db.query(`INSERT INTO chat_group_announcements (id, conversation_id, author_user_id, body) VALUES ($1, $2, $3, 'orphan')`, [newId('gan'), w.threadId, w.coach.userId])).rejects.toThrow()

    const said = await w.send(w.maya, 'Maya said this')
    const insertAnnouncement = (body: string, author: Actor, at: string) => db.query(
      `INSERT INTO chat_group_announcements (id, conversation_id, author_user_id, body, message_id, created_at) SELECT $1, conversation_id, $3, $2, id, ${at} FROM messages WHERE id = $4`, [newId('gan'), body, author.userId, said])
    await expect(insertAnnouncement('Maya said this', w.maya, 'created_at')).resolves.toBeDefined()
    await expect(insertAnnouncement('Maya said this', w.coach, 'created_at')).rejects.toThrow(/match its source/)
    await expect(insertAnnouncement('Different text', w.maya, 'created_at')).rejects.toThrow(/match its source/)
    await expect(insertAnnouncement('Maya said this', w.maya, `created_at + interval '1 minute'`)).rejects.toThrow(/match its source/)
    const insertPin = (body: string, author: Actor, at: string) => db.query(
      `INSERT INTO chat_group_pins (id, conversation_id, kind, message_id, body, author_user_id, origin_at, pinned_by_user_id) SELECT $1, conversation_id, 'message', id, $2, $3, ${at}, $4 FROM messages WHERE id = $5`, [newId('gpn'), body, author.userId, w.coach.userId, said])
    await expect(insertPin('Different text', w.maya, 'created_at')).rejects.toThrow(/match its source/)
    await expect(insertPin('Maya said this', w.coach, 'created_at')).rejects.toThrow(/match its source/)
    await expect(insertPin('Maya said this', w.maya, `created_at - interval '1 hour'`)).rejects.toThrow(/match its source/)
    const announcedBy = await db.query<{ id: string }>(`SELECT id FROM chat_group_announcements WHERE body = 'Maya said this'`)
    await expect(db.query(`INSERT INTO chat_group_pins (id, conversation_id, kind, announcement_id, body, author_user_id, origin_at, pinned_by_user_id) SELECT $1, conversation_id, 'announcement', id, 'Tampered', author_user_id, created_at, $3 FROM chat_group_announcements WHERE id = $2`, [newId('gpn'), announcedBy[0].id, w.coach.userId])).rejects.toThrow(/match its source/)

    await expect(db.query(`UPDATE chat_group_announcements SET body = 'Edited' WHERE id = $1`, [mine])).rejects.toThrow(/cannot be edited/)
    const pin = await pinRecord(w, { announcementId: mine }, w.coach)
    await expect(db.query(`UPDATE chat_group_pins SET body = 'Edited' WHERE id = $1`, [pin])).rejects.toThrow(/cannot be edited/)
  })

  it('allows only one pin per source, and a deleted pin can be made again', async () => {
    const w = await world()
    const message = await w.send(w.coach, 'Pin me')
    const first = await pinRecord(w, { messageId: message }, w.coach)
    await expect(pinRecord(w, { messageId: message }, w.coach)).rejects.toThrow()
    await db.query(`DELETE FROM chat_group_pins WHERE id = $1`, [first])
    await expect(pinRecord(w, { messageId: message }, w.coach)).resolves.toBeDefined()
  })
})

describe('group records: deletion', () => {
  const counts = async () => ({
    announcements: (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM chat_group_announcements`))[0].n,
    pins: (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM chat_group_pins`))[0].n,
  })

  it('deleting the source message removes its announcement and pins together and nothing else', async () => {
    const w = await world()
    const source = await w.send(w.coach, 'Announced text')
    const a = await announce(w, w.coach, 'Announced text', 'now()', source)
    await pinRecord(w, { announcementId: a }, w.coach)
    const kept = await announce(w, w.coach, 'Unrelated announcement')
    await pinRecord(w, { announcementId: kept }, w.coach)
    const pinned = await w.send(w.maya, 'Pinned member text')
    await pinRecord(w, { messageId: pinned }, w.maya)
    const survivor = await w.send(w.sam, 'Another pinned text')
    await pinRecord(w, { messageId: survivor }, w.sam)
    expect(await counts()).toEqual({ announcements: 2, pins: 4 })
    await db.query(`DELETE FROM messages WHERE id = $1`, [source])
    expect(await counts()).toEqual({ announcements: 1, pins: 3 })
    await db.query(`DELETE FROM messages WHERE id = $1`, [pinned])
    expect(await counts()).toEqual({ announcements: 1, pins: 2 })
    const d = await details(w.sam, w.threadId)
    expect(d.announcements.items.map((i) => i.text)).toEqual(['Unrelated announcement'])
    expect(d.pins.items.map((i) => i.text).sort()).toEqual(['Another pinned text', 'Unrelated announcement'])
    expect(JSON.stringify(d)).not.toMatch(/Announced text|Pinned member text/)
  })

  it('deleting an account retains every announcement and pin, showing the deleted account’s own as Deleted account', async () => {
    const w = await world()
    const own = await announce(w, w.olive, 'Olive announcement')
    await pinRecord(w, { announcementId: own }, w.olive)
    const oliveMessage = await w.send(w.olive, 'Olive message')
    await pinRecord(w, { messageId: oliveMessage }, w.coach)
    const coachMessage = await w.send(w.coach, 'Coach message')
    await pinRecord(w, { messageId: coachMessage }, w.olive)
    const keep = await announce(w, w.coach, 'Coach announcement')
    await pinRecord(w, { announcementId: keep }, w.coach)
    const pinnedByOlive = await announce(w, w.coach, 'Coach announcement pinned by Olive')
    await pinRecord(w, { announcementId: pinnedByOlive }, w.olive)
    expect(await counts()).toEqual({ announcements: 3, pins: 5 })
    const messagesBefore = (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM messages`))[0].n
    await db.query(`UPDATE bookings SET status = 'cancelled' WHERE booked_by_user_id = $1`, [w.olive.userId])
    await as(w.olive)('account.delete', { confirm: 'DELETE' })
    expect(await counts()).toEqual({ announcements: 3, pins: 5 })
    const d = await details(w.maya, w.threadId)
    expect(d.pins.items.map((i) => [i.text, i.author.label]).sort((a, b) => a[0].localeCompare(b[0]))).toEqual([
      ['Coach announcement', 'Alex Rivera'], ['Coach announcement pinned by Olive', 'Alex Rivera'], ['Coach message', 'Alex Rivera'],
      ['Olive announcement', 'Deleted account'], ['Olive message', 'Deleted account'],
    ])
    expect(JSON.stringify(d)).not.toMatch(/Olive Quinn|Deleted user/)
    expect(d.announcements.items.filter((i) => i.author.label === 'Deleted account').map((i) => i.text)).toEqual(['Olive announcement'])
    expect((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM messages`))[0].n).toBe(messagesBefore)
  })

  it('a deletion that rolls back leaves every record in place, and unpin deletes only the pin', async () => {
    const w = await world()
    const source = await w.send(w.coach, 'Announced text')
    const a = await announce(w, w.coach, 'Announced text', 'now()', source)
    const pin = await pinRecord(w, { announcementId: a }, w.coach)
    const before = await counts()
    await announce(w, w.maya, 'Blocked deletion keeps me')
    await expect(as(w.maya)('account.delete', { confirm: 'DELETE' })).rejects.toMatchObject({ code: 'conflict' })
    expect(await counts()).toEqual({ announcements: before.announcements + 1, pins: before.pins })
    await db.query(`DELETE FROM chat_group_announcements WHERE body = 'Blocked deletion keeps me'`)
    await expect(tx(async (t) => {
      await t.query(`DELETE FROM messages WHERE id = $1`, [source])
      expect((await t.query<{ n: number }>(`SELECT count(*)::int AS n FROM chat_group_announcements`))[0].n).toBe(0)
      throw new Error('abort')
    })).rejects.toThrow('abort')
    expect(await counts()).toEqual(before)
    await tx(async (t) => {
      await t.query(`DELETE FROM chat_group_pins WHERE id = $1`, [pin])
      throw new Error('abort unpin')
    }).catch(() => undefined)
    expect(await counts()).toEqual(before)
    await db.query(`DELETE FROM chat_group_pins WHERE id = $1`, [pin])
    expect(await counts()).toEqual({ announcements: before.announcements, pins: before.pins - 1 })
    expect((await details(w.maya, w.threadId)).announcements.items.map((i) => i.text)).toEqual(['Announced text'])
  })
})
