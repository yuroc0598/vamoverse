import { CONNECTOR_COPY } from '@/lib/format'
import { clientDisplayFor } from '@/server/modules/connect/display'
import { requireOnboarded } from '@/server/auth/guards'
import { db } from '@/server/db'
import { computedRoles, type McpRole } from '@/server/mcp/auth'
import { getOAuthClient } from '@/server/mcp/oauth/grants'
import { normalizeScopes, type AssistantScope } from '@/server/mcp/oauth/config'
import { connectorEnabled } from '@/server/modules/connect/flag'
import { maybeAutoApprove } from '@/server/modules/connect/grants'
import { headers } from 'next/headers'
import { notFound, redirect } from 'next/navigation'
import { ConsentForm } from './consent-form'

const ROLE_PRIORITY: McpRole[] = ['coach', 'parent', 'player', 'hitter']

function hintedScopes(oauthQuery: string | undefined, registered: AssistantScope[]): AssistantScope[] | null {
  if (!oauthQuery) return null
  const hinted = normalizeScopes(new URLSearchParams(oauthQuery).get('scope'))
  if (!hinted.length) return null
  return hinted.filter((s) => registered.includes(s))
}

export default async function ConsentPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (!connectorEnabled()) notFound()
  const actor = await requireOnboarded()
  const params = await searchParams
  const clientId = typeof params.client_id === 'string' ? params.client_id : undefined
  // Forward the RAW incoming consent query (incl. library signature params):
  // the consent endpoint verifies its exact bytes, so any re-encoding or
  // subset fails. x-pathname carries pathname + raw search (see proxy.ts);
  // the reconstruction is a test-only fallback.
  const head = await headers()
  const xpath = head.get('x-pathname') ?? ''
  const oauthQuery = xpath.includes('?')
    ? xpath.slice(xpath.indexOf('?') + 1)
    : new URLSearchParams(
      Object.entries(params).flatMap(([k, v]) => (typeof v === 'string' ? [[k, v]] : [])),
    ).toString()
  if (!clientId) notFound()
  const client = await getOAuthClient(db, clientId)
  if (!client) notFound()
  const roles = await computedRoles(db, actor)
  const role = ROLE_PRIORITY.find((r) => roles.includes(r)) ?? 'player'
  if (oauthQuery) {
    const cookie = head.get('cookie') ?? ''
    const auto = await maybeAutoApprove(db, actor.userId, client.clientId, oauthQuery, cookie)
    if (auto) redirect(auto.url)
  }
  const hinted = hintedScopes(oauthQuery, client.scopes)
  const offered = hinted ?? client.scopes
  if (!offered.length) {
    return (
      <>
        <h1 className="text-base font-medium">{CONNECTOR_COPY.allowTitle}</h1>
        <p className="text-sm text-muted-foreground" role="alert">{CONNECTOR_COPY.allowUnknownLevel}</p>
      </>
    )
  }
  const display = clientDisplayFor(client.clientName, client.redirectUris)
  const destHost = (() => {
    try {
      const uri = oauthQuery ? new URLSearchParams(oauthQuery).get('redirect_uri') : null
      if (uri) return new URL(uri).hostname.toLowerCase()
    } catch {
      // fall through to the registered host
    }
    return display.hosts[0] ?? null
  })()
  return (
    <>
      <h1 className="text-base font-medium">{CONNECTOR_COPY.allowTitle}</h1>
      <p className="text-sm">{CONNECTOR_COPY.allowSubtitle.replace('{name}', display.name)}</p>
      {!display.verified && <p className="text-sm font-medium text-amber-700" role="note">{CONNECTOR_COPY.unverifiedApp}</p>}
      {destHost && <p className="text-sm text-muted-foreground">{CONNECTOR_COPY.allowSentTo.replace('{host}', destHost)}</p>}
      <ConsentForm clientId={client.clientId} offered={offered} oauthQuery={oauthQuery} role={role} />
    </>
  )
}
