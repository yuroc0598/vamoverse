const env = (name: string) => process.env[name]?.trim() || undefined

function isProduction(): boolean {
  return process.env.NODE_ENV === 'production'
}

export function appUrl(): string {
  return (env('APP_URL') || env('NEXT_PUBLIC_APP_URL') || 'http://localhost:3000').replace(/\/$/, '')
}

export const devToolsEnabled = (): boolean => !isProduction()

export function devKey(): string | undefined {
  return env('VAMO_DEV_KEY')
}

export type PaymentsMode = 'stripe' | 'dev'
export function paymentsMode(): PaymentsMode {
  if (env('STRIPE_SECRET_KEY')) return 'stripe'
  if (isProduction()) throw new Error('Stripe is not configured')
  return 'dev'
}

export const devPaymentsEnabled = (): boolean => !isProduction() && !env('STRIPE_SECRET_KEY')

export const emailMode = (): 'resend' | 'log' => (env('RESEND_API_KEY') ? 'resend' : 'log')
export const smsMode = (): 'twilio' | 'log' | 'off' =>
  env('TWILIO_ACCOUNT_SID') && env('TWILIO_AUTH_TOKEN') && env('TWILIO_FROM') ? 'twilio' : isProduction() ? 'off' : 'log'
export const smsDailyBudget = (): number => Math.max(1, Number(env('SMS_DAILY_BUDGET')) || 1000)
export const devCodes = (): boolean => !isProduction() && smsMode() !== 'twilio'
export const adultGroupsEnabled = (): boolean => {
  const value = env('ADULT_GROUPS_ENABLED')?.toLowerCase()
  if (value === undefined) return process.env.NODE_ENV === 'test'
  return value === '1' || value === 'true' || value === 'on'
}
export const aiEnabled = (): boolean => Boolean(env('ANTHROPIC_API_KEY'))

export const appleTeamId = (): string | undefined => env('APPLE_TEAM_ID')

export function apnsConfig() {
  const keyId = env('APNS_KEY_ID')
  const privateKey = env('APNS_PRIVATE_KEY')?.replace(/\\n/g, '\n')
  const teamId = appleTeamId()
  return keyId && privateKey && teamId ? { keyId, privateKey, teamId, topic: env('APNS_TOPIC') || 'com.vamoverse.app' } : null
}

export function pushMode(): 'apns' | 'log' | 'off' {
  const forced = env('PUSH_MODE')
  if (forced === 'apns' || forced === 'log' || forced === 'off') return forced
  return apnsConfig() ? 'apns' : isProduction() ? 'off' : 'log'
}

export function secret(name: 'AUTH_SECRET' | 'CRON_SECRET' | 'LINK_SECRET'): string {
  const value = env(name)
  if (value) return value
  if (isProduction()) throw new Error(`${name} is required in production`)
  return `development-only-${name.toLowerCase()}`
}

const REQUIRED_IN_PRODUCTION = [
  'DATABASE_URL', 'APP_URL', 'AUTH_SECRET', 'STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'STRIPE_PRO_PRICE_ID', 'CRON_SECRET', 'LINK_SECRET',
  'RESEND_API_KEY', 'EMAIL_FROM',
  'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM',
]

export function missingProductionConfig(): string[] {
  if (!isProduction()) return []
  return REQUIRED_IN_PRODUCTION.filter((name) => !env(name))
}
