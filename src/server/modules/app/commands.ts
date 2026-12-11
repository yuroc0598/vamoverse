import { z } from 'zod'
import { command } from '../../commands/define'
import { fail } from '../../errors'
import { connectorEnabled } from '../connect/flag'
import { fixtureCaps } from '../../fixture-caps'

export function eventDetailsEnabled(): boolean {
  const override = fixtureCaps()?.eventDetails
  if (override !== undefined) return override
  // CTO ruling: ships ON by default; VAMO_EVENT_DETAILS=0 is the kill switch.
  return process.env.VAMO_EVENT_DETAILS !== '0'
}

export function reportV3Enabled(): boolean {
  const override = fixtureCaps()?.reportV3
  if (override !== undefined) return override
  // CTO ruling: ships ON by default; VAMO_REPORT_V3=0 is the kill switch.
  return process.env.VAMO_REPORT_V3 !== '0'
}

export function privacyEnabled(): boolean {
  return process.env.VAMO_PRIVACY !== '0'
}

function requirePrivacy(): void {
  if (!privacyEnabled()) throw fail.forbidden('Privacy switches are not on yet.', { reason: 'privacy_off' })
}

export const appCommands = {
  'app.capabilities': command({
    summary: 'Which app surfaces are on for this build: connector (Connect AI agents), eventDetails (event details redesign) and privacy (find-me-by switches). Clients gate UI on these; every connect.* still enforces connector_off server-side.',
    access: 'user',
    mutates: false,
    input: z.object({}),
    run: () => Promise.resolve({ connector: connectorEnabled(), eventDetails: eventDetailsEnabled(), privacy: privacyEnabled(), reportV3: reportV3Enabled() }),
  }),
}
