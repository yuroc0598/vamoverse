import { selfPlayViolations } from '../../scripts/fixture-guard'

export interface FixtureCaps {
  connector?: boolean
  eventDetails?: boolean
  reportV3?: boolean
}

// Fixture-only lane override for capability flags, read per request:
// VAMO_FIXTURE_CAPS_OVERRIDE="connector=0,eventDetails=1" (either key optional).
// Takes precedence over VAMO_CONNECTOR / VAMO_EVENT_DETAILS, including the
// connect.* server enforcement (same flag functions). Null unless the
// isolated self-play fixture guards pass; never active in production.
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
