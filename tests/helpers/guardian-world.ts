import { addJunior } from '@/api/sdk.gen'
import { db } from './db'
import { inDays, makeProvider, makeSeries, makeUser, verifySafety } from './factories'
import { as } from './run'

export async function world() {
  const coach = await makeProvider('Alex Rivera')
  await verifySafety(coach)
  const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Junior clinic', audience: 'all', capacity: 8, priceCents: 0, methods: [], startDate: inDays(3), allowOverlap: true })
  const slug = (await db.query<{ slug: string }>(`SELECT slug FROM providers WHERE id = $1`, [coach.providerId]))[0].slug
  const guardian = await makeUser('Dave Kim')
  const kid = async (name: string) => (await as(guardian)(addJunior, { body: { displayName: name, birthDate: `${new Date().getUTCFullYear() - 9}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } } }))!.id
  return { coach, sessionId, slug, guardian, kid }
}
