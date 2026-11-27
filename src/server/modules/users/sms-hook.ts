import { createHmac, timingSafeEqual } from 'node:crypto'
import { logger } from '@/lib/logger'
import { PHONE_NOT_SUPPORTED, toNorthAmericanPhone } from '@/lib/phone'
import type { Db } from '../../db'
import { consume } from '../../ratelimit'
import { sendSms } from '../notifications/channels'

const TOLERANCE_SECONDS = 300
const CODES_PER_NUMBER_PER_HOUR = 5
const ALL_CODES_PER_HOUR = 300

export interface HookReply { status: number; body: { error: { http_code: number; message: string } } | null }

const refuse = (status: number, message: string): HookReply => ({ status, body: { error: { http_code: status, message } } })

function verifyHookSignature(secret: string, headers: { id: string | null; timestamp: string | null; signature: string | null }, body: string, now = Date.now()): boolean {
  const { id, timestamp, signature } = headers
  if (!id || !timestamp || !signature || !/^\d+$/.test(timestamp)) return false
  if (Math.abs(now / 1000 - Number(timestamp)) > TOLERANCE_SECONDS) return false
  const key = Buffer.from(secret.replace(/^v1,/, '').replace(/^whsec_/, ''), 'base64')
  const expected = createHmac('sha256', key).update(`${id}.${timestamp}.${body}`).digest()
  return signature.split(' ').some((part) => {
    const [version, value] = part.split(',')
    if (version !== 'v1' || !value) return false
    const given = Buffer.from(value, 'base64')
    return given.length === expected.length && timingSafeEqual(given, expected)
  })
}

export async function handleSmsHook(db: Db, secret: string | undefined, headers: { id: string | null; timestamp: string | null; signature: string | null }, body: string): Promise<HookReply> {
  if (!secret) return refuse(503, 'Text message sign-in isn’t available right now.')
  if (!verifyHookSignature(secret, headers, body)) return refuse(401, 'Invalid signature.')
  let payload: { user?: { phone?: string }; sms?: { otp?: string } }
  try { payload = JSON.parse(body) } catch { return refuse(400, 'Invalid request.') }
  const phone = toNorthAmericanPhone(payload.user?.phone ?? '')
  const otp = payload.sms?.otp
  if (!otp || !/^\d{4,10}$/.test(otp)) return refuse(400, 'Invalid request.')
  if (!phone) return refuse(400, PHONE_NOT_SUPPORTED)
  if (!(await consume(db, 'phone-code:all', ALL_CODES_PER_HOUR, 3600)) || !(await consume(db, `phone-code:number:${phone}`, CODES_PER_NUMBER_PER_HOUR, 3600))) {
    return refuse(429, 'Too many codes. Please wait a bit and try again.')
  }
  if (!(await sendSms(phone, `Your Vamoverse code is ${otp}.`))) {
    logger.error('auth.sms_hook_send_failed', {})
    return refuse(500, 'We can’t send text messages right now. Please try again later.')
  }
  return { status: 200, body: null }
}
