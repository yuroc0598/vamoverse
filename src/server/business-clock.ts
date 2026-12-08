import { selfPlayViolations } from '../../scripts/fixture-guard'

const UTC_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/

/** Fixture time for business dates only. Do not use for credentials, expiry or elapsed timers. */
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
