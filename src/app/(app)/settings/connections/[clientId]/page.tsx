import { EmeraldPage, EpBarBack } from '@/components/emerald/page'
import { CONNECTOR_COPY as C } from '@/lib/format'
import type { ConnectorRole } from '@/lib/agent-disconnect'
import { dayLabel, lastUsedLabel } from '@/lib/agent-display'
import { requireOnboarded } from '@/web/guards'
import { ask } from '@/web/ask'
import { notFound } from 'next/navigation'
import { connectorEnabled } from '@/web/config'
import { getCoachSettings, listAgents, listPlayers } from '@/api/sdk.gen'
import { clientDisplayFor } from '@/web/links'
import { clients as lookupClients } from '@/web/session'
import { ManageAgent } from './manage-agent'

export default async function ManageAgentPage({ params }: { params: Promise<{ clientId: string }> }) {
  if (!connectorEnabled()) notFound()
  const actor = await requireOnboarded()
  const { clientId } = await params
  const { items: grants } = await ask(listAgents, {})
  const grant = grants.find((g) => g.clientId === clientId)
  if (!grant) notFound()
  const views = await lookupClients([grant.clientId])
  const client = views[grant.clientId]
  const name = client ? clientDisplayFor(client.clientName || grant.clientName, client.redirectUris).name : grant.clientName
  const settings = actor.providerId ? await ask(getCoachSettings).catch(() => null) : null
  const parenting = settings ? false : await ask(listPlayers, {}).then((p) => p.items.some((player) => player.guardianUserId)).catch(() => false)
  const role: ConnectorRole = settings?.offersCoaching ? 'coach' : settings?.offersHitting ? 'hitter' : parenting ? 'parent' : 'player'
  return (
    <EmeraldPage title={name} tone="bar" back={<EpBarBack href="/settings/connections" label={C.listTitle} />}>
      <div className="space-y-5">
        <p className="text-[15px] text-[#61686B]">{C.connectedOn.replace('{date}', dayLabel(new Date(grant.connectedAt)))} · {lastUsedLabel(grant.lastUsedAt)}</p>
        <ManageAgent clientId={grant.clientId} name={name} scopes={grant.scopes} role={role} />
      </div>
    </EmeraldPage>
  )
}
