export type FixtureEnv = Record<string, string | undefined>

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]', '::1'])

const LIVE_KEYS = [
  'STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'RESEND_API_KEY', 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM',
  'ANTHROPIC_API_KEY', 'APNS_KEY_ID', 'APNS_PRIVATE_KEY',
]

export const EGRESS_CONTRACT = 'allowlisted-policy'

const ENVIRONMENTS = new Set(['development', 'test'])

const set = (env: FixtureEnv, name: string) => Boolean(env[name]?.trim())

export function selfPlayViolations(env: FixtureEnv): string[] {
  const out: string[] = []
  if (env.VAMO_FIXTURE_OPT_IN !== 'self-play') out.push('VAMO_FIXTURE_OPT_IN=self-play is required')
  if (env.NODE_ENV === 'production') out.push('NODE_ENV is production')
  else if (!ENVIRONMENTS.has(env.NODE_ENV ?? '')) out.push('NODE_ENV must be development or test')
  let hostPort: string | null = null
  try {
    const url = new URL(env.DATABASE_URL ?? '')
    if (!/^postgres(ql)?:$/.test(url.protocol)) out.push('DATABASE_URL is not a postgres URL')
    else if (!LOOPBACK.has(url.hostname) || !url.port) out.push('DATABASE_URL must be a loopback host with an explicit port')
    else hostPort = `${url.hostname}:${url.port}`
  } catch {
    out.push('DATABASE_URL is missing or unreadable')
  }
  if (hostPort === null || env.VAMO_FIXTURE_DISPOSABLE_DB !== hostPort) out.push('VAMO_FIXTURE_DISPOSABLE_DB must name the same loopback host:port as DATABASE_URL')
  if (env.VAMO_FIXTURE_EGRESS === 'blocked') out.push('VAMO_FIXTURE_EGRESS=blocked is not a claim this fixture can make; the runner states allowlisted-policy')
  else if (env.VAMO_FIXTURE_EGRESS !== EGRESS_CONTRACT) out.push(`VAMO_FIXTURE_EGRESS=${EGRESS_CONTRACT} is required`)
  for (const key of LIVE_KEYS) if (set(env, key)) out.push(`${key} is set`)
  if (env.PUSH_MODE !== 'off') out.push('PUSH_MODE=off is required')
  if (env.LOG_SINK !== 'off') out.push('LOG_SINK=off must be supplied')
  return out
}

export function assertSelfPlayEnv(env: FixtureEnv): void {
  const violations = selfPlayViolations(env)
  if (violations.length) throw new Error(`Self-play fixture refused, nothing written: ${violations.join('; ')}.`)
}
