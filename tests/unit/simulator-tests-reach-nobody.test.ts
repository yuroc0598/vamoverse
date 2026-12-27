import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { NOBODY_OUTSIDE } from '../../scripts/e2e-ios/stack'

const OWN_PYTHON = resolve('backend/.venv/bin/python')
const PYTHON = process.env.PYTHON || (existsSync(OWN_PYTHON) ? OWN_PYTHON : 'python3')
const LIVE = {
  STRIPE_SECRET_KEY: 'sk_live_x', STRIPE_WEBHOOK_SECRET: 'whsec_x', STRIPE_PRO_PRICE_ID: 'price_x', RESEND_API_KEY: 're_x',
  TWILIO_ACCOUNT_SID: 'AC_x', TWILIO_AUTH_TOKEN: 'x', TWILIO_FROM: '+14155550100', ANTHROPIC_API_KEY: 'x', PUSH_MODE: 'apns',
  APNS_KEY_ID: 'x', APNS_PRIVATE_KEY: 'x', APPLE_TEAM_ID: 'x', LOG_ENDPOINT: 'https://example.com', LOG_HEADERS: 'x',
}
const WAYS_OUT = `
from app.core import settings as s
print(s.payments_mode(), s.email_mode(), s.sms_mode(), s.push_mode(), s.ai_enabled(), bool(s.env("LOG_ENDPOINT")))`
const WEBSITE = `
require('@next/env').loadEnvConfig(process.argv[1], true, { info() {}, error() {} })
console.log(${JSON.stringify(Object.keys(LIVE))}.filter((name) => process.env[name] && process.env[name] !== 'off').join())`

describe('the simulator tests on a computer with live keys', () => {
  const folder = mkdtempSync(join(tmpdir(), 'vamo-live-'))
  const file = join(folder, '.env.local')
  writeFileSync(file, Object.entries(LIVE).map(([name, value]) => `${name}=${value}`).join('\n'))
  const python = (env: Record<string, string>) => execFileSync(PYTHON, ['-m', 'dotenv', '-f', file, 'run', '--no-override', '--', PYTHON, '-c', WAYS_OUT], {
    cwd: resolve('backend'), encoding: 'utf8', env: { PATH: process.env.PATH, NODE_ENV: 'development', ...env },
  }).trim()
  const website = (env: Record<string, string>) => execFileSync(process.execPath, ['-e', WEBSITE, folder], {
    encoding: 'utf8', env: { PATH: process.env.PATH, NODE_ENV: 'development', ...env },
  }).trim()

  it('would reach Stripe, email, texts, phones and the assistant if nobody stopped them', () => {
    expect(python({})).toBe('stripe resend twilio apns True True')
    expect(website({}).split(',')).toEqual(Object.keys(LIVE))
  })

  it('reaches none of them, whether the keys are in the settings file or in the terminal', () => {
    for (const terminal of [{}, LIVE]) {
      expect(python({ ...terminal, ...NOBODY_OUTSIDE })).toBe('dev log log off False False')
      expect(website({ ...terminal, ...NOBODY_OUTSIDE })).toBe('APPLE_TEAM_ID')
    }
  })
})
