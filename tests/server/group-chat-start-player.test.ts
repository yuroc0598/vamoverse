import { beforeEach, describe, expect, it } from 'vitest'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

describe('messages.start with offeringId for a booked player (269b)', () => {
  it('opens the group thread for the booking family, refuses strangers and non-group offerings', async () => {
    const coach = await makeProvider('Alex Rivera')
    const maya = await makeUser('Maya Chen')
    const stranger = await makeUser('Rae Outsider')
    const clinic = await makeSeries(coach, { title: '3.5 Doubles Clinic', kind: 'group', capacity: 4, startTime: '18:00' })
    await as(maya)('bookings.create', { sessionId: clinic.sessionIds[0] })
    const mine = await as(maya)('messages.start', { offeringId: clinic.offering.id })
    expect(typeof mine.threadId).toBe('string')
    const again = await as(maya)('messages.start', { offeringId: clinic.offering.id })
    expect(again.threadId).toBe(mine.threadId)
    const coachView = await as(coach)('messages.start', { offeringId: clinic.offering.id })
    expect(coachView.threadId).toBe(mine.threadId)
    await expect(as(stranger)('messages.start', { offeringId: clinic.offering.id })).rejects.toMatchObject({ code: 'not_found' })
    const privateLesson = await makeSeries(coach, { title: 'Private', kind: 'private', capacity: 1, startTime: '09:00' })
    await expect(as(maya)('messages.start', { offeringId: privateLesson.offering.id })).rejects.toMatchObject({ code: 'not_found' })
  })
})
