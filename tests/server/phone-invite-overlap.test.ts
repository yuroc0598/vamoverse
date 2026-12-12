import { beforeEach, describe, expect, it } from 'vitest'
import { resetDb } from '../helpers/db'
import { inDays, makeProvider, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'
import type { ProviderActor } from '@/server/commands/define'

beforeEach(resetDb)

const lesson = (extra: Record<string, unknown> = {}) => ({
  kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 8000, methods: ['cash'],
  startDate: inDays(4), startTime: '17:45', durationMinutes: 90, holidays: 'keep', ...extra,
})

const attempt = (coach: ProviderActor, input: Record<string, unknown>) =>
  as(coach)('offerings.create', input as never).then(
    (ok) => ({ status: 'ok' as const, ok }),
    (err: { status?: number; details?: { reason?: string }; message?: string }) =>
      ({ status: 'err' as const, http: err.status, reason: err.details?.reason, message: err.message }),
  )

describe('phone-invite overlap (frame 224)', () => {
  it('a phone-invited private at an overlapping time loses to the overlap check (409 + clash text)', async () => {
    const coach: ProviderActor = await makeProvider('Alex Rivera')
    await as(coach)('offerings.create', lesson() as never)
    const clash = await attempt(coach, lesson({ startTime: '18:00', forPhone: '+14155550199', forName: 'Sammy' }))
    expect(clash).toMatchObject({ status: 'err', http: 409, reason: 'overlap_empty' })
  })

  it('a group create carrying For/phone is rejected before overlap (client must create bare, then add)', async () => {
    const coach: ProviderActor = await makeProvider('Alex Rivera')
    const parent = await makeUser('Maya Parent')
    const kid = await as(parent)('family.addJunior', {
      displayName: 'Maya', birthDate: `${new Date().getUTCFullYear() - 11}-04-01`,
      guardianConsent: true, level: { tier: 'green_ball' },
    }) as unknown as { id: string }
    const group = { kind: 'group', title: 'Junior Group', capacity: 6, priceCents: 800, methods: ['cash'], startDate: inDays(4), startTime: '17:45', durationMinutes: 90, holidays: 'keep' }
    expect(await attempt(coach, { ...group, forPlayerId: kid.id, forPhone: '+14155550199', forName: 'Sammy' }))
      .toMatchObject({ status: 'err', http: 400, reason: 'for_one_person' })
    expect(await attempt(coach, { ...group, forPhone: '+14155550199', forName: 'Sammy' }))
      .toMatchObject({ status: 'err', http: 400, reason: 'student_kind' })
    expect(await attempt(coach, group)).toMatchObject({ status: 'ok' })
  })
})
