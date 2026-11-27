import { createHmac } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import * as channels from '@/server/modules/notifications/channels'
import { handleSmsHook } from '@/server/modules/users/sms-hook'
import { resetDb } from '../helpers/db'

beforeEach(resetDb)
afterEach(() => { vi.restoreAllMocks() })

const KEY = Buffer.from('test-secret-key-for-hooks').toString('base64')
const SECRET = `v1,whsec_${KEY}`

function signed(payload: unknown, at = Math.floor(Date.now() / 1000), key = KEY) {
  const body = JSON.stringify(payload)
  const id = `msg_${at}`
  const sig = createHmac('sha256', Buffer.from(key, 'base64')).update(`${id}.${at}.${body}`).digest('base64')
  return { headers: { id, timestamp: String(at), signature: `v1,${sig}` }, body }
}

const hook = (phone: string, otp = '123456') => signed({ user: { phone }, sms: { otp } })

describe('Supabase Send SMS hook (phone sign-in)', () => {
  it('texts US, Canada and Puerto Rico numbers through our SMS sender', async () => {
    const sms = vi.spyOn(channels, 'sendSms').mockResolvedValue(true)
    for (const phone of ['+14155550100', '16045550100', '+17875550100']) {
      const { headers, body } = hook(phone)
      expect(await handleSmsHook(db, SECRET, headers, body)).toEqual({ status: 200, body: null })
    }
    expect(sms.mock.calls.map((c) => c[0])).toEqual(['+14155550100', '+16045550100', '+17875550100'])
    expect(sms.mock.calls[0][1]).toBe('Your Vamoverse code is 123456.')
  })

  it('refuses other countries and Caribbean area codes with the app’s message, without texting', async () => {
    const sms = vi.spyOn(channels, 'sendSms').mockResolvedValue(true)
    for (const phone of ['+18765550100', '+447911123456', '+18095550100']) {
      const { headers, body } = hook(phone)
      expect(await handleSmsHook(db, SECRET, headers, body)).toEqual({ status: 400, body: { error: { http_code: 400, message: 'Only US and Canada mobile numbers are supported for now.' } } })
    }
    expect(sms).not.toHaveBeenCalled()
  })

  it('refuses everything without a secret, a valid signature or a fresh timestamp', async () => {
    const sms = vi.spyOn(channels, 'sendSms').mockResolvedValue(true)
    const good = hook('+14155550100')
    expect((await handleSmsHook(db, undefined, good.headers, good.body)).status).toBe(503)
    expect((await handleSmsHook(db, SECRET, { ...good.headers, signature: 'v1,AAAA' }, good.body)).status).toBe(401)
    expect((await handleSmsHook(db, SECRET, good.headers, good.body.replace('0100', '0101'))).status).toBe(401)
    const old = signed({ user: { phone: '+14155550100' }, sms: { otp: '123456' } }, Math.floor(Date.now() / 1000) - 600)
    expect((await handleSmsHook(db, SECRET, old.headers, old.body)).status).toBe(401)
    const other = signed({ user: { phone: '+14155550100' }, sms: { otp: '123456' } }, undefined, Buffer.from('another-key').toString('base64'))
    expect((await handleSmsHook(db, SECRET, other.headers, other.body)).status).toBe(401)
    expect(sms).not.toHaveBeenCalled()
  })

  it('caps codes to one number', async () => {
    vi.spyOn(channels, 'sendSms').mockResolvedValue(true)
    for (let i = 0; i < 5; i++) {
      const { headers, body } = hook('+14155550100')
      expect((await handleSmsHook(db, SECRET, headers, body)).status).toBe(200)
    }
    const { headers, body } = hook('+14155550100')
    expect((await handleSmsHook(db, SECRET, headers, body)).status).toBe(429)
  })
})
