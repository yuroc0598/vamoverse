import { CONNECTOR_COPY as C } from '@/lib/format'
import { clientDisplayFor } from '@/web/links'
import { requireOnboarded } from '@/web/guards'
import { ask } from '@/web/ask'
import { getAccount } from '@/api/sdk.gen'
import { normalizeScopes } from '@/web/oauth'
import type { AssistantScope } from '@/web/oauth'
import type { McpRole } from '@/web/session'
import { connectorEnabled } from '@/web/config'
import { consent } from '@/web/session'
import { headers } from 'next/headers'
import { notFound, redirect } from 'next/navigation'
import { Avatar } from '@/components/avatar'
import { EmeraldPage, EpBarBack } from '@/components/emerald/page'
import { ConsentForm } from './consent-form'

const ROLE_PRIORITY: McpRole[] = ['coach', 'hitter', 'parent', 'player']
const ROLE_LABEL: Record<McpRole, string> = { coach: C.roleCoach, hitter: C.roleHitter, parent: C.roleParent, player: C.rolePlayer }
const STEP_KEYS = ['claude', 'chatgpt', 'other']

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
  const back = STEP_KEYS.includes(result.client.clientId)
    ? `/settings/connections/connect/${result.client.clientId}`
    : '/settings/connections'
  if (!offered.length) {
    return (
      <EmeraldPage title={C.allowNameTitle.replace('{name}', display.name)} tone="bar" back={<EpBarBack href={back} label="Back" />}>
        <p className="text-[15px] text-[#61686B]" role="alert">{C.allowUnknownLevel}</p>
      </EmeraldPage>
    )
  }
  const account = await ask(getAccount, {}).catch(() => null)
  return (
    <EmeraldPage title={C.allowNameTitle.replace('{name}', display.name)} tone="bar" back={<EpBarBack href={back} label="Back" />}>
      <div className="space-y-4">
        <div className="flex items-center gap-2 rounded-[16px] bg-white px-4 py-3">
          <span className="text-[15px] text-[#61686B]">{C.signingInAs}</span>
          <Avatar name={actor.displayName} photoUrl={account?.photoUrl} size={24} />
          <span className="text-[15px] text-[#1D2124]"><strong>{actor.displayName}</strong> · {ROLE_LABEL[role]}</span>
        </div>
        {!display.verified && (
          <p className="text-[13px] text-[#61686B]" role="note">{destHost ? C.uncheckedWarning.replace('{host}', destHost) : C.uncheckedWarningShort}</p>
        )}
        <ConsentForm clientId={result.client.clientId} name={display.name} offered={offered} oauthQuery={oauthQuery} role={role} stepsUrl={back} />
      </div>
    </EmeraldPage>
  )
}
