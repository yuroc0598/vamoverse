import { SubHeader } from '@/components/hub-rows'
import { CONNECTOR_COPY } from '@/lib/format'
import { requireOnboarded } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'
import { notFound } from 'next/navigation'
import { connectorEnabled } from '@/server/modules/connect/flag'
import { ConnectionsList } from './connections-list'

export default async function ConnectionsPage() {
  if (!connectorEnabled()) notFound()
  const actor = await requireOnboarded()
  const [{ grants }, { clients }] = await Promise.all([
    runAs(actor)('connect.list', {}),
    runAs(actor)('connect.clients', {}),
  ])
  return (
    <>
      <SubHeader href="/settings" back={CONNECTOR_COPY.connectAgent} title={CONNECTOR_COPY.title} />
      <ConnectionsList grants={grants} clients={clients} />
    </>
  )
}
