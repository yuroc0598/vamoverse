import { beforeAll, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { loadActor, type Actor } from '@/server/modules/users/accounts'
import { seed } from '../../scripts/seed-data'
import { resetDb } from '../helpers/db'
import { as } from '../helpers/run'

const byPhone = async (phone: string): Promise<Actor> => {
  const [u] = await db.query<{ id: string }>(`SELECT id FROM users WHERE phone = $1`, [phone])
  return (await loadActor(db, u.id))!
}

let alex: Actor, maya: Actor, sarah: Actor, dave: Actor

beforeAll(async () => {
  await resetDb()
  expect(await seed()).toBe(true)
  ;[alex, maya, sarah, dave] = await Promise.all(['+14155550101', '+14155550103', '+14155550104', '+14155550105'].map(byPhone))
}, 120_000)

describe('r4 persona fixtures: group chats with identifiable adult members', () => {
  const group = async (who: Actor, title: string) => {
    const threads = await as(who)('messages.threads', {}) as unknown as { id: string; title: string; kind: string }[] | { threads: { id: string; title: string; kind: string }[] }
    const list = Array.isArray(threads) ? threads : threads.threads
    return list.find((t) => t.title === title || t.title.startsWith(`${title} · `))!
  }

  it.each(['Cardio Tennis', 'Saturday Match Play'])('%s: Maya and Sarah see each other by name and can pick each other for a mention; Alex is the coach and can pick both', async (title) => {
    const forMaya = await as(maya)('messages.members', { threadId: (await group(maya, title)).id, mentionPicker: true })
    expect(forMaya.members.map((m) => [m.label, m.shownAs, m.coach, m.mention !== null]).sort((a, b) => String(a[0]).localeCompare(String(b[0])))).toEqual([['Alex Rivera', 'real', true, true], ['Sarah Patel', 'real', false, true]])
    const forSarah = await as(sarah)('messages.members', { threadId: (await group(sarah, title)).id })
    expect(forSarah.members.map((m) => [m.label, m.shownAs, m.me, m.mention !== null]).sort((a, b) => String(a[0]).localeCompare(String(b[0])))).toEqual([['Alex Rivera', 'real', false, true], ['Maya Chen', 'real', false, true], ['Sarah Patel', 'real', true, false]])
    expect(forSarah).toMatchObject({ muted: false, notifyTier: 'all' })
    const forAlex = await as(alex)('messages.members', { threadId: (await group(alex, title)).id, mentionPicker: true })
    expect(forAlex.members.map((m) => m.label).sort()).toEqual(['Maya Chen', 'Sarah Patel'])
    expect(await db.query(`SELECT 1 FROM conversation_members m JOIN conversations c ON c.id = m.conversation_id WHERE c.title = $1 AND m.muted_at IS NOT NULL`, [title])).toEqual([])
  })

  it('the 3.5 Doubles Clinic chat keeps its made-up names, and no child is a member or searchable in any group', async () => {
    const forMaya = await as(maya)('messages.members', { threadId: (await group(maya, '3.5 Doubles Clinic')).id })
    expect(forMaya.members.find((m) => !m.me && !m.coach)!.shownAs).toBe('alias')
    const kids = ['Mia', 'Noah', 'Leo', 'Kai', 'Ren', 'Ava', 'Ravi']
    for (const who of [maya, sarah, dave]) for (const q of kids) {
      expect(JSON.stringify(await as(who)('messages.search', { q }))).not.toContain(`${q} `)
    }
    for (const title of ['Cardio Tennis', 'Saturday Match Play']) {
      expect(JSON.stringify(await as(maya)('messages.members', { threadId: (await group(maya, title)).id }))).not.toMatch(/Mia|Noah|Leo|Kai|Ren |Ava|Ravi/)
    }
    expect(await db.query(`SELECT 1 FROM conversation_members m JOIN users u ON u.id = m.user_id JOIN conversations c ON c.id = m.conversation_id
      WHERE c.kind <> 'direct' AND u.display_name ~ '(Mia|Noah|Leo|Kai|Ren|Ava|Ravi) '`)).toEqual([])
  })
})
