import { it, vi } from 'vitest'
import { db } from '@/server/db'
import { loadActor } from '@/server/modules/users/accounts'
import { CALENDAR_FIXTURE_NOW, seedCalendarFixture } from '../../scripts/calendar-fixture'
import { seed } from '../../scripts/seed-data'
import { resetDb } from '../helpers/db'
import { as } from '../helpers/run'

it('probe states', async () => {
  await resetDb(); await seed()
  for (const key of ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'RESEND_API_KEY', 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM', 'ANTHROPIC_API_KEY', 'APNS_KEY_ID', 'APNS_PRIVATE_KEY']) vi.stubEnv(key, '')
  vi.stubEnv('NODE_ENV', 'test'); vi.stubEnv('PUSH_MODE', 'off'); vi.stubEnv('LOG_SINK', 'off'); vi.stubEnv('VAMO_FIXTURE_EGRESS', 'allowlisted-policy')
  vi.stubEnv('VAMO_FIXTURE_DISPOSABLE_DB', new URL(process.env.DATABASE_URL!).host); vi.stubEnv('VAMO_FIXTURE_OPT_IN', 'self-play'); vi.stubEnv('VAMO_FIXTURE_BUSINESS_NOW', CALENDAR_FIXTURE_NOW)
  await seedCalendarFixture()
  const [u] = await db.query<{ id: string }>(`SELECT id FROM users WHERE email = 'alex@demo.vamoverse.app'`)
  const alex = (await loadActor(db, u.id))!
  const days = (await as(alex)('calendar.days', { from: '2026-12-13', to: '2026-12-20' })) as unknown as { days: { date: string; items: unknown[] }[] }
  console.log('DAYS-EXT', JSON.stringify(days.days.map((d) => [d.date, d.items.length])))
  const [maya] = await db.query<{ id: string }>(`SELECT id FROM players WHERE user_id = (SELECT id FROM users WHERE email = 'maya@demo.vamoverse.app')`)
  const cardio = await db.query(`SELECT s.id, s.starts_at, (SELECT count(*)::int FROM bookings b WHERE b.session_id = s.id AND b.status IN ('held','invited','confirmed','offered','attended','no_show')) AS taken, o.capacity
    FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE o.title = 'Cardio Tennis' AND s.status = 'scheduled' ORDER BY s.starts_at LIMIT 2`)
  console.log('CARDIO', JSON.stringify(cardio))
  const mayabooked = await db.query(`SELECT session_id FROM bookings WHERE player_id = $1 AND status IN ('held','invited','confirmed','offered','attended','no_show')`, [maya.id])
  console.log('MAYA-SESSIONS', mayabooked.length)
}, 300_000)
