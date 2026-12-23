import { SubHeader } from '@/components/hub-rows'
import { CONNECTOR_COPY } from '@/lib/format'
import { requireOnboarded } from '@/web/guards'
import { ask } from '@/web/ask'
import { notFound } from 'next/navigation'
import { connectorEnabled } from '@/web/config'
import { ConnectionsList } from './connections-list'
import { clientDisplayFor } from '@/web/links'
import { PREAPPROVAL_FAMILIES } from '@/web/links'
import { clients as lookupClients } from '@/web/session'
import { listAgents, listAvailableAgents } from '@/api/sdk.gen'

export default async function ConnectionsPage() {
  if (!connectorEnabled()) notFound()
  await requireOnboarded()
  const [{ items: grants }, { items: clients }] = await Promise.all([
    ask(listAgents, {}),
    ask(listAvailableAgents, {}),
  ])
  const views = await lookupClients(grants.map((grant) => grant.clientId))
  const display: Record<string, { name: string; verified: boolean }> = {}
  for (const grant of grants) {
    const client = views[grant.clientId]
    if (client) {
      const shown = clientDisplayFor(client.clientName || grant.clientName, client.redirectUris)
      display[grant.clientId] = { name: shown.name, verified: shown.verified }
    } else {
      const family = (PREAPPROVAL_FAMILIES as readonly string[]).includes(grant.clientId) ? grant.clientId : null
      const verified = family === 'claude' || family === 'chatgpt'
      display[grant.clientId] = { name: grant.clientName, verified }
    }
  }
  return (
    <>
      <SubHeader href="/settings" back={CONNECTOR_COPY.connectAgent} title={CONNECTOR_COPY.title} />
      <ConnectionsList grants={grants} clients={clients} display={display} />
    </>
  )
}
