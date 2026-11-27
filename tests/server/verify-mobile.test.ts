import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { commands } from '@/server/commands/registry'
import * as channels from '@/server/modules/notifications/channels'
import { ensureActor, loadActor, type Actor } from '@/server/modules/users/accounts'
import { DEV_PHONE_CODE } from '@/server/modules/users/phone'
import { newId } from '@/server/ids'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)
afterEach(() => vi.restoreAllMocks())

const fresh = (email = 'nico@example.com') => ensureActor(db, { id: newId('usr'), email, name: 'Nico' })
const reload = async (a: Actor) => (await loadActor(db, a.userId))!

describe('verifying a mobile number', () => {
  it('texts a code, verifies it, and the account passes the gate', async () => {
    const sms = vi.spyOn(channels, 'sendSms').mockResolvedValue(true)
    const nico = await fresh()
    expect(nico).toMatchObject({ phoneVerified: false, askTexts: true })
    const sent = await as(nico)('account.sendPhoneCode', { phone: '(415) 555-0100' })
    expect(sent).toMatchObject({ phone: '+14155550100', attemptsLeft: 5 })
    expect(new Date(sent.expiresAt).getTime() - Date.now()).toBeGreaterThan(9 * 60_000)
    expect(new Date(sent.resendAt).getTime() - Date.now()).toBeLessThanOrEqual(30_000)
    expect(sms).toHaveBeenCalledWith('+14155550100', expect.stringContaining(DEV_PHONE_CODE))
    const done = await as(nico)('account.verifyPhone', { phone: '415-555-0100', code: DEV_PHONE_CODE })
    expect(done).toMatchObject({ phone: '+14155550100', phoneVerified: true })
    const me = await reload(nico)
    expect(me).toMatchObject({ phoneVerified: true, phone: '+14155550100' })
    expect(await as(me)('account.get', {})).toMatchObject({ phoneVerified: true, phone: '+14155550100' })
    expect(await db.query(`SELECT 1 FROM phone_verifications`)).toHaveLength(0)
  })

  it('stores codes hashed and never returns them', async () => {
    vi.spyOn(channels, 'sendSms').mockResolvedValue(true)
    const nico = await fresh()
    const sent = await as(nico)('account.sendPhoneCode', { phone: '+14155550100' })
    expect(JSON.stringify(sent)).not.toContain(DEV_PHONE_CODE)
    const [row] = await db.query<{ code_hash: string }>(`SELECT code_hash FROM phone_verifications`)
    expect(row.code_hash).not.toContain(DEV_PHONE_CODE)
  })

  it('waits 30 seconds between codes and counts wrong tries', async () => {
    vi.spyOn(channels, 'sendSms').mockResolvedValue(true)
    const nico = await fresh()
    await as(nico)('account.sendPhoneCode', { phone: '+14155550100' })
    await expect(as(nico)('account.sendPhoneCode', { phone: '+14155550100' })).rejects.toMatchObject({ code: 'rate_limited', details: { reason: 'resend_too_soon' } })
    for (let i = 4; i >= 1; i--) {
      await expect(as(nico)('account.verifyPhone', { phone: '+14155550100', code: '123456' })).rejects.toMatchObject({ details: { reason: 'code_wrong', attemptsLeft: i } })
    }
    await expect(as(nico)('account.verifyPhone', { phone: '+14155550100', code: '123456' })).rejects.toMatchObject({ details: { reason: 'too_many_attempts', attemptsLeft: 0 } })
    await expect(as(nico)('account.verifyPhone', { phone: '+14155550100', code: DEV_PHONE_CODE })).rejects.toMatchObject({ details: { reason: 'too_many_attempts' } })
    await db.query(`UPDATE phone_verifications SET resend_at = now() - interval '1 second'`)
    await as(nico)('account.sendPhoneCode', { phone: '+14155550100' })
    await expect(as(nico)('account.verifyPhone', { phone: '+14155550100', code: DEV_PHONE_CODE })).resolves.toMatchObject({ phoneVerified: true })
  })

  it('refuses expired codes, codes for another number, and junk numbers', async () => {
    vi.spyOn(channels, 'sendSms').mockResolvedValue(true)
    const nico = await fresh()
    await expect(as(nico)('account.sendPhoneCode', { phone: '12' })).rejects.toMatchObject({ details: { reason: 'invalid_phone' } })
    await expect(as(nico)('account.verifyPhone', { phone: '+14155550100', code: DEV_PHONE_CODE })).rejects.toMatchObject({ details: { reason: 'no_code' } })
    await as(nico)('account.sendPhoneCode', { phone: '+14155550100' })
    await expect(as(nico)('account.verifyPhone', { phone: '+14155550111', code: DEV_PHONE_CODE })).rejects.toMatchObject({ details: { reason: 'no_code' } })
    await db.query(`UPDATE phone_verifications SET expires_at = now() - interval '1 second'`)
    await expect(as(nico)('account.verifyPhone', { phone: '+14155550100', code: DEV_PHONE_CODE })).rejects.toMatchObject({ details: { reason: 'code_expired' } })
  })

  it('limits codes per hour', async () => {
    vi.spyOn(channels, 'sendSms').mockResolvedValue(true)
    const nico = await fresh()
    for (let i = 0; i < 5; i++) {
      await as(nico)('account.sendPhoneCode', { phone: '+14155550100' })
      await db.query(`UPDATE phone_verifications SET resend_at = now() - interval '1 second'`)
    }
    await expect(as(nico)('account.sendPhoneCode', { phone: '+14155550100' })).rejects.toMatchObject({ details: { reason: 'rate_limited' } })
  })

  it('allows one verified number per person: refuses a number verified elsewhere, takes over a typed copy', async () => {
    vi.spyOn(channels, 'sendSms').mockResolvedValue(true)
    const owner = await makeUser('Owner')
    const ownerPhone = (await reload(owner)).phone!
    const nico = await fresh()
    await expect(as(nico)('account.sendPhoneCode', { phone: ownerPhone })).rejects.toMatchObject({ code: 'conflict', details: { reason: 'phone_taken' } })
    const typed = await ensureActor(db, { id: newId('usr'), email: 'typed@example.com', phone: '+14155550177', name: 'Typed' })
    await as(nico)('account.sendPhoneCode', { phone: '+14155550177' })
    await as(nico)('account.verifyPhone', { phone: '+14155550177', code: DEV_PHONE_CODE })
    expect((await reload(nico)).phone).toBe('+14155550177')
    expect((await reload(typed)).phone).toBeNull()
  })

  it('changes a verified number only once the new one is confirmed', async () => {
    vi.spyOn(channels, 'sendSms').mockResolvedValue(true)
    const maya = await makeUser('Maya')
    const before = (await reload(maya)).phone
    await as(maya)('account.sendPhoneCode', { phone: '+14155550188' })
    expect((await reload(maya)).phone).toBe(before)
    await as(maya)('account.verifyPhone', { phone: '+14155550188', code: DEV_PHONE_CODE })
    expect(await reload(maya)).toMatchObject({ phone: '+14155550188', phoneVerified: true })
  })
})

describe('the gate', () => {
  it('stops an unverified account everywhere except a short allowlist', async () => {
    const nico = await fresh()
    await expect(as(nico)('family.list', {})).rejects.toMatchObject({ code: 'forbidden', details: { reason: 'phone_not_verified' } })
    await expect(as(nico)('onboarding.complete', { displayName: 'Nico', adult: true })).rejects.toMatchObject({ details: { reason: 'phone_not_verified' } })
    await expect(as(nico)('account.get', {})).resolves.toMatchObject({ phoneVerified: false })
    await expect(as(nico)('notifications.list', {})).resolves.toMatchObject({ items: [] })
    await expect(as(nico)('account.me', {})).resolves.toMatchObject({ phoneVerified: false })
  })

  it('covers every signed-in command except the allowlist (checked from the registry)', async () => {
    const allowed = Object.entries(commands)
      .filter(([, c]) => c.access !== 'public' && (c as { verifiedPhone?: string }).verifiedPhone === 'exempt').map(([n]) => n).sort()
    expect(allowed).toEqual(['account.delete', 'account.get', 'account.sendPhoneCode', 'account.setTexts', 'account.verifyPhone',
      'devices.register', 'devices.unregister', 'notifications.list', 'notifications.markRead'])
    const nico = await fresh()
    for (const [name, c] of Object.entries(commands)) {
      if (c.access === 'public' || allowed.includes(name)) continue
      await expect(as(nico)(name as never, {} as never), name).rejects.toMatchObject({ details: { reason: 'phone_not_verified' } })
    }
  })

  it('refuses booking and paying for a signed-in account that hasn’t verified', async () => {
    const coach = await makeProvider()
    const { sessionIds: [sessionId] } = await makeSeries(coach)
    const nico = await fresh()
    await expect(as(nico)('bookings.create', { sessionId })).rejects.toMatchObject({ code: 'forbidden', details: { reason: 'phone_not_verified' } })
    await expect(as(nico)('sessions.view', { sessionId })).resolves.toMatchObject({ session: { id: sessionId } })
  })
})

describe('texts are opt-in', () => {
  it('start off, are asked once, and follow the answer', async () => {
    vi.spyOn(channels, 'sendSms').mockResolvedValue(true)
    const nico = await fresh()
    await as(nico)('account.sendPhoneCode', { phone: '+14155550100' })
    await as(nico)('account.verifyPhone', { phone: '+14155550100', code: DEV_PHONE_CODE })
    const verified = await reload(nico)
    expect(verified).toMatchObject({ askTexts: true })
    expect(await as(verified)('account.get', {})).toMatchObject({ notifySms: false })
    const answered = await as(verified)('account.setTexts', { notifySms: true })
    expect(answered).toMatchObject({ askTexts: false })
    expect(await as(verified)('account.get', {})).toMatchObject({ notifySms: true })
  })

  it('can be answered in onboarding, and changing the setting later counts as an answer', async () => {
    const a = await makeUser('Ann', { onboard: false })
    await db.query(`UPDATE users SET sms_asked_at = NULL WHERE id = $1`, [a.userId])
    const onboarded = await as(await reload(a))('onboarding.complete', { displayName: 'Ann', adult: true, notifySms: true, level: { ntrp: 3.5 } })
    expect(onboarded).toMatchObject({ askTexts: false })
    const b = await makeUser('Bea')
    await db.query(`UPDATE users SET sms_asked_at = NULL WHERE id = $1`, [b.userId])
    await as(b)('account.update', { notifySms: false })
    expect(await reload(b)).toMatchObject({ askTexts: false })
  })
})

describe('signing in with a text code', () => {
  it('counts as verified for that number (new and existing accounts)', async () => {
    const created = await ensureActor(db, { id: newId('usr'), phone: '+14155550123', name: 'Phone', phoneConfirmed: true })
    expect(created).toMatchObject({ phoneVerified: true, phone: '+14155550123' })
    const emailFirst = await fresh('later@example.com')
    const again = await ensureActor(db, { id: emailFirst.userId, email: 'later@example.com', phone: '+14155550124', phoneConfirmed: true })
    expect(again).toMatchObject({ phoneVerified: true, phone: '+14155550124' })
  })

  it('does not take a number another account has verified', async () => {
    const owner = await makeUser('Owner')
    const phone = (await reload(owner)).phone!
    const other = await fresh()
    const signedIn = await ensureActor(db, { id: other.userId, email: 'nico@example.com', phone, phoneConfirmed: true })
    expect(signedIn.phoneVerified).toBe(false)
  })
})

describe('code guessing (review #9)', () => {
  it('counts every wrong guess, even when they arrive at once', async () => {
    const nico = await makeUser('Nico', { verified: false, onboard: false })
    await as(nico)('account.sendPhoneCode', { phone: '(415) 555-0123' })
    const results = await Promise.allSettled(Array.from({ length: 10 }, () => as(nico)('account.verifyPhone', { phone: '415-555-0123', code: '123456' })))
    const reasons = results.map((r) => (r.status === 'rejected' ? (r.reason as { details?: { reason?: string } }).details?.reason : 'ok'))
    expect(reasons.filter((r) => r === 'code_wrong').length).toBeLessThanOrEqual(4)
    expect(reasons.filter((r) => r === 'too_many_attempts').length).toBeGreaterThanOrEqual(6)
    await expect(as(nico)('account.verifyPhone', { phone: '415-555-0123', code: DEV_PHONE_CODE })).rejects.toMatchObject({ details: { reason: 'too_many_attempts' } })
  })
})
