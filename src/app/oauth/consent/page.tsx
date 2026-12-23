import { CONNECTOR_COPY } from '@/lib/format'
import { clientDisplayFor } from '@/web/links'
import { requireOnboarded } from '@/web/guards'
import { normalizeScopes } from '@/web/oauth'
import type { AssistantScope } from '@/web/oauth'
import type { McpRole } from '@/web/session'
import { connectorEnabled } from '@/web/config'
import { consent } from '@/web/session'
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
  await requireOnboarded()
  const params = await searchParams
  const clientId = typeof params.client_id === 'string' ? params.client_id : undefined
  const head = await headers()
  const xpath = head.get('x-pathname') ?? ''
  const oauthQuery = xpath.includes('?')
    ? xpath.slice(xpath.indexOf('?') + 1)
    : new URLSearchParams(
      Object.entries(params).flatMap(([k, v]) => (typeof v === 'string' ? [[k, v]] : [])),
    ).toString()
  if (!clientId) notFound()
  const cookie = head.get('cookie') ?? ''
  const result = await consent(clientId, oauthQuery, cookie)
  if (!result) notFound()
  if (result.redirect) redirect(result.redirect)
  const hinted = hintedScopes(oauthQuery, result.client.scopes)
  const offered = hinted ?? result.client.scopes
  if (!offered.length) {
    return (
      <>
        <h1 className="text-base font-medium">{CONNECTOR_COPY.allowTitle}</h1>
        <p className="text-sm text-muted-foreground" role="alert">{CONNECTOR_COPY.allowUnknownLevel}</p>
      </>
    )
  }
  const role = ROLE_PRIORITY.find((r) => result.roles.includes(r)) ?? 'player'
  const display = clientDisplayFor(result.client.clientName, result.client.redirectUris)
  const destHost = (() => {
    try {
      const uri = oauthQuery ? new URLSearchParams(oauthQuery).get('redirect_uri') : null
      if (uri) return new URL(uri).hostname.toLowerCase()
    } catch {
    }
    return display.hosts[0] ?? null
  })()
  return (
    <>
      <h1 className="text-base font-medium">{CONNECTOR_COPY.allowTitle}</h1>
      <p className="text-sm">{CONNECTOR_COPY.allowSubtitle.replace('{name}', display.name)}</p>
      {!display.verified && <p className="text-sm font-medium text-amber-700" role="note">{CONNECTOR_COPY.unverifiedApp}</p>}
      {destHost && <p className="text-sm text-muted-foreground">{CONNECTOR_COPY.allowSentTo.replace('{host}', destHost)}</p>}
      <ConsentForm clientId={result.client.clientId} offered={offered} oauthQuery={oauthQuery} role={role} />
    </>
  )
}
