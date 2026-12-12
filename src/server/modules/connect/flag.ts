import { fixtureCaps } from '../../fixture-caps'

export function connectorEnabled(): boolean {
  const override = fixtureCaps()?.connector
  if (override !== undefined) return override
  // CTO ruling: ships ON by default; VAMO_CONNECTOR=0 is the kill switch.
  return process.env.VAMO_CONNECTOR !== '0'
}

// Route kill-switch (v66: 403 to match the connect.* commands' forbidden;
// unified at 404 per the 6.5 CTO gate spec (6.5 line and merged line).
export function connectorOffResponse(): Response | null {
  if (connectorEnabled()) return null
  return Response.json({ error: 'connector_off' }, { status: 404 })
}
