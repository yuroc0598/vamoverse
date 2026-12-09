import { selfPlayViolations } from '../../scripts/fixture-guard'

function guarded(name: string): void {
  if (process.env.NODE_ENV === 'production') return
  if (selfPlayViolations(process.env).length) {
    throw new Error(`${name} requires the isolated self-play fixture environment.`)
  }
}

export function fixtureOtpCode(): string | null {
  const code = process.env.VAMO_FIXTURE_OTP_CODE?.trim()
  if (!code || process.env.NODE_ENV === 'production') return null
  guarded('VAMO_FIXTURE_OTP_CODE')
  return code
}

export function fixtureOtpTtlMs(): number | null {
  const raw = process.env.VAMO_FIXTURE_OTP_TTL_SECONDS?.trim()
  if (!raw || process.env.NODE_ENV === 'production') return null
  guarded('VAMO_FIXTURE_OTP_TTL_SECONDS')
  const seconds = Number(raw)
  if (!Number.isFinite(seconds) || seconds <= 0) {
    throw new Error('VAMO_FIXTURE_OTP_TTL_SECONDS must be a positive number of seconds.')
  }
  return Math.floor(seconds * 1000)
}
