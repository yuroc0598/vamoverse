import { SubHeader } from '@/components/hub-rows'
import { CONNECTOR_COPY } from '@/lib/format'
import { requireOnboarded } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'
import { notFound } from 'next/navigation'
import { connectorEnabled } from '@/server/modules/connect/flag'
import { ConnectionsList } from './connections-list'
import { getOAuthClient } from '@/server/mcp/oauth/grants'
import { clientDisplayFor } from '@/server/modules/connect/display'
import { PREAPPROVAL_FAMILIES } from '@/server/modules/connect/preapprovals'
import { db } from '@/server/db'

export default async function ConnectionsPage() {
  if (!connectorEnabled()) notFound()
  const actor = await requireOnboarded()
  const [{ grants }, { clients }] = await Promise.all([
    runAs(actor)('connect.list', {}),
    runAs(actor)('connect.clients', {}),
  ])
  const display: Record<string, { name: string; verified: boolean }> = {}
  for (const grant of grants) {
    const client = await getOAuthClient(db, grant.clientId)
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
