export function connectorEnabled(): boolean {
  return process.env.VAMO_CONNECTOR === '1'
}

// 6.5 connector kill-switch: every connector HTTP route returns 404
// `connector_off` when the flag is off — before auth, before any DB write,
// and before the request reaches the OAuth library. Unset = OFF.
export function connectorOffResponse(): Response | null {
  if (connectorEnabled()) return null
  return Response.json({ error: 'connector_off' }, { status: 404 })
}
