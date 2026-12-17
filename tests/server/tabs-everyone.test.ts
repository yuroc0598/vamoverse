import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'
import { commands } from '@/server/commands/registry'

beforeEach(resetDb)

describe('one set of tabs for everyone', () => {
  it('player, parent, paid hitter and coach all get Calendar · Chat · Find · Me', async () => {
    const player = await makeUser('Maya Chen')
    const parent = await makeUser('Dave Kim')
    await as(parent)('family.addJunior', { displayName: 'Leo Kim', birthDate: `${new Date().getUTCFullYear() - 10}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } })
    const hitter = await makeProvider('Sam Okafor', { coaching: false, hitting: true })
    await db.query(`UPDATE providers SET offers_coaching = false, offers_hitting = true WHERE id = $1`, [hitter.providerId])
    const coach = await makeProvider('Alex Rivera')
    for (const who of [player, parent, hitter, coach]) {
      const me = (await as(who)('account.me', {}))!
      expect(me.tabs.map((t) => [t.key, t.label])).toEqual([['calendar', 'Calendar'], ['chat', 'Chat'], ['find', 'Find'], ['me', 'Me']])
    }
  })

  it('the Me page has no row that opens the old crew list, and nothing says crew', async () => {
    const coach = await makeProvider('Alex Rivera')
    const page = JSON.stringify(await as(coach)('me.get', {}))
    expect(page).not.toMatch(/\/crew|crew/i)
  })

  it('no command summary says students or crew', () => {
    // 79-2 intended: messages.contacts names "Student entries" for
    // juniors-only families (contact-share pickers must exclude them).
    const allowed = new Set(['messages.contacts'])
    const said = Object.entries(commands as Record<string, { summary: string }>).filter(([name, c]) => !allowed.has(name) && /\bstudents?\b|\bcrew\b/i.test(c.summary)).map(([name]) => name)
    expect(said).toEqual([])
  })
})
