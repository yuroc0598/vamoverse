import Link from 'next/link'
import { Avatar } from '@/components/avatar'
import { EmeraldPage, EpBarBack } from '@/components/emerald/page'
import { CONNECTOR_COPY as C } from '@/lib/format'
import { agentName, dayLabel, lastUsedLabel, levelOf } from '@/lib/agent-display'
import { requireOnboarded } from '@/web/guards'
import { ask } from '@/web/ask'
import { notFound } from 'next/navigation'
import { connectorEnabled } from '@/web/config'
import { listAgents, listAvailableAgents } from '@/api/sdk.gen'
import { clientDisplayFor } from '@/web/links'
import { clients as lookupClients } from '@/web/session'
import { cn } from '@/lib/utils'

export default async function ConnectionsPage() {
  if (!connectorEnabled()) notFound()
  await requireOnboarded()
  const [{ items: grants }, { items: available }] = await Promise.all([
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
      display[grant.clientId] = { name: grant.clientName, verified: false }
    }
  }
  const addable = available.filter((c) => !grants.some((g) => g.clientId === c.clientId))
  return (
    <EmeraldPage title={C.listTitle} tone="bar" back={<EpBarBack href="/settings" label="Settings" />}>
      <div className="space-y-5">
        <p className="text-[15px] text-[#61686B]">{C.listIntro}</p>
        {grants.length > 0 && (
          <section className="space-y-2">
            <h2 className="text-[15px] text-[#61686B]">{C.connectedSection}</h2>
            <ul className="divide-y divide-[#ECEEEE] rounded-[16px] bg-white">
              {grants.map((grant) => {
                const name = display[grant.clientId]?.name ?? grant.clientName
                const write = levelOf(grant.scopes) === 'write'
                return (
                  <li key={grant.clientId}>
                    <Link href={`/settings/connections/${grant.clientId}`} data-log="agent.manage"
                      className="flex items-center gap-3 px-4 py-3">
                      <Avatar name={name} size={30} />
                      <span className="min-w-0 flex-1">
                        <span className="block text-[15px] font-semibold text-[#1D2124]">{name}</span>
                        <span className="block text-[13px] text-[#61686B]">{C.connectedOn.replace('{date}', dayLabel(new Date(grant.connectedAt)))} · {lastUsedLabel(grant.lastUsedAt)}</span>
                        {grant.state === 'preapproved'
                          ? <span className="mt-1 block text-[13px] text-[#61686B]">{C.waitingToConnect}</span>
                          : <span className={cn('mt-1 inline-block rounded-full px-2 py-0.5 text-[13px] font-medium',
                            write ? 'bg-[#E8F6EF] text-[#2E7D4F]' : 'bg-[#EEF1F0] text-[#61686B]')}>
                            {write ? C.readAndChange : C.readOnly}
                          </span>}
                      </span>
                      <span className="flex h-[34px] shrink-0 items-center rounded-full bg-[#E8F1EC] px-4 text-[15px] font-semibold text-[#335746]">{C.manage}</span>
                    </Link>
                  </li>
                )
              })}
            </ul>
          </section>
        )}
        <section className="space-y-2">
          <h2 className="text-[15px] text-[#61686B]">{C.addTitle}</h2>
          {addable.length === 0 ? (
            <p className="text-[15px] text-[#61686B]">{C.allConnected}</p>
          ) : (
            <ul className="divide-y divide-[#ECEEEE] rounded-[16px] bg-white">
              {addable.map((client) => (
                <li key={client.key}>
                  <Link href={`/settings/connections/connect/${client.key}`} data-log="agent.connect"
                    className="flex items-center gap-3 px-4 py-3">
                    <Avatar name={agentName(client.key, client.name)} size={30} />
                    <span className="min-w-0 flex-1">
                      <span className="block text-[15px] font-semibold text-[#1D2124]">{agentName(client.key, client.name)}</span>
                      {client.key === 'other' && <span className="block text-[13px] text-[#61686B]">{C.otherAssistantDesc}</span>}
                    </span>
                    <span className="flex h-[34px] shrink-0 items-center rounded-full bg-[#E8F1EC] px-4 text-[15px] font-semibold text-[#335746]">{C.connect}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </EmeraldPage>
  )
}
