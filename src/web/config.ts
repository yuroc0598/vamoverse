import { selfPlayViolations } from '../../scripts/fixture-guard'

const env = (name: string) => process.env[name]?.trim() || undefined

function isProduction(): boolean {
  return process.env.NODE_ENV === 'production'
}

export function appUrl(): string {
  return (env('APP_URL') || env('NEXT_PUBLIC_APP_URL') || 'http://localhost:3000').replace(/\/$/, '')
}

export const apiUrl = () => (env('API_URL') || 'http://127.0.0.1:8000').replace(/\/$/, '')

export const isRemoteBackend = () => env('API_URL') !== undefined

export function secret(name: 'AUTH_SECRET' | 'CRON_SECRET' | 'LINK_SECRET' | 'MCP_DRAFT_SECRET' | 'INTERNAL_SECRET'): string {
  const value = env(name)
  if (value) return value
  if (isProduction()) throw new Error(`${name} is required in production`)
  return `development-only-${name.toLowerCase()}`
}

export const internalSecret = () => secret('INTERNAL_SECRET')

const REQUIRED_IN_PRODUCTION = [
  'API_URL', 'DATABASE_URL', 'APP_URL', 'AUTH_SECRET', 'STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'STRIPE_PRO_PRICE_ID', 'CRON_SECRET', 'LINK_SECRET',
  'RESEND_API_KEY', 'EMAIL_FROM',
  'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM',
]

export function missingProductionConfig(): string[] {
  if (!isProduction()) return []
  const required = process.env.API_URL?.trim()
    ? [...REQUIRED_IN_PRODUCTION.filter((name) => name !== 'DATABASE_URL'), 'INTERNAL_SECRET']
    : REQUIRED_IN_PRODUCTION
  return required.filter((name) => !env(name))
}

export type PaymentsMode = 'stripe' | 'dev'
export function paymentsMode(): PaymentsMode {
  if (env('STRIPE_SECRET_KEY')) return 'stripe'
  if (isProduction()) throw new Error('Stripe is not configured')
  return 'dev'
}

export const devPaymentsEnabled = (): boolean => !isProduction() && !env('STRIPE_SECRET_KEY')

export const devCodes = (): boolean => !isProduction() && smsMode() !== 'twilio'

export const emailMode = (): 'resend' | 'log' => (env('RESEND_API_KEY') ? 'resend' : 'log')

export const smsMode = (): 'twilio' | 'log' | 'off' =>
  env('TWILIO_ACCOUNT_SID') && env('TWILIO_AUTH_TOKEN') && env('TWILIO_FROM') ? 'twilio' : isProduction() ? 'off' : 'log'

export const adultGroupsEnabled = (): boolean => {
  const value = env('ADULT_GROUPS_ENABLED')?.toLowerCase()
  if (value === undefined) return true
  return value === '1' || value === 'true' || value === 'on'
}

export interface FixtureCaps {
  connector?: boolean
  eventDetails?: boolean
  reportV3?: boolean
}

export function fixtureCaps(): FixtureCaps | null {
  const raw = process.env.VAMO_FIXTURE_CAPS_OVERRIDE?.trim()
  if (!raw || process.env.NODE_ENV === 'production') return null
  if (selfPlayViolations(process.env).length) {
    throw new Error('VAMO_FIXTURE_CAPS_OVERRIDE requires the isolated self-play fixture environment.')
  }
  const out: FixtureCaps = {}
  for (const part of raw.split(',')) {
    const [k, v] = part.split('=').map((s) => s.trim())
    if ((k !== 'connector' && k !== 'eventDetails' && k !== 'reportV3') || (v !== '0' && v !== '1')) {
      throw new Error('VAMO_FIXTURE_CAPS_OVERRIDE must be "connector=0|1,eventDetails=0|1,reportV3=0|1".')
    }
    out[k] = v === '1'
  }
  return out
}

export function connectorEnabled(): boolean {
  const override = fixtureCaps()?.connector
  if (override !== undefined) return override
  return process.env.VAMO_CONNECTOR !== '0'
}

const UTC_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/

export function fixtureBusinessNow(): Date | null {
  const value = process.env.VAMO_FIXTURE_BUSINESS_NOW
  if (value === undefined || process.env.NODE_ENV === 'production') return null
  if (selfPlayViolations(process.env).length) {
    throw new Error('Business clock requires the isolated self-play fixture environment.')
  }
  const normalized = value.includes('.') ? value : value.replace(/Z$/, '.000Z')
  const time = Date.parse(normalized)
  if (!UTC_INSTANT.test(value) || !Number.isFinite(time) || new Date(time).toISOString() !== normalized) {
    throw new Error('VAMO_FIXTURE_BUSINESS_NOW must be an exact UTC ISO instant.')
  }
  return new Date(time)
}

export function businessNow(): Date {
  return fixtureBusinessNow() ?? new Date()
}
