import { CONNECTOR_COPY as C } from '@/lib/format'
import type { ConnectorRole } from '@/lib/agent-disconnect'
import { agentName } from '@/lib/agent-display'
import { requireOnboarded } from '@/web/guards'
import { ask } from '@/web/ask'
import { notFound } from 'next/navigation'
import { connectorEnabled } from '@/web/config'
import { getAccount, getCoachSettings, listAvailableAgents, listPlayers } from '@/api/sdk.gen'
import { Avatar } from '@/components/avatar'
import { EmeraldPage, EpBarBack } from '@/components/emerald/page'
import { AllowForm } from './allow-form'

const STEP_KEYS = ['claude', 'chatgpt', 'other']
const ROLE_LABEL: Record<ConnectorRole, string> = { coach: C.roleCoach, hitter: C.roleHitter, parent: C.roleParent, player: C.rolePlayer }

export default async function AllowAgentPage({ params }: { params: Promise<{ key: string }> }) {
  if (!connectorEnabled()) notFound()
  const actor = await requireOnboarded()
  const { key } = await params
  if (!STEP_KEYS.includes(key)) notFound()
  const { items } = await ask(listAvailableAgents, {})
  const client = items.find((c) => c.key === key)
  if (!client) notFound()
  const name = agentName(client.key, client.name)
  const settings = actor.providerId ? await ask(getCoachSettings).catch(() => null) : null
  const parenting = settings ? false : await ask(listPlayers, {}).then((p) => p.items.some((player) => player.guardianUserId)).catch(() => false)
  const role: ConnectorRole = settings?.offersCoaching ? 'coach' : settings?.offersHitting ? 'hitter' : parenting ? 'parent' : 'player'
  const account = await ask(getAccount, {}).catch(() => null)
  const back = `/settings/connections/connect/${key}`
  return (
    <EmeraldPage title={C.allowNameTitle.replace('{name}', name)} tone="bar" back={<EpBarBack href={back} label="Back" />}>
      <div className="space-y-4">
        <div className="flex items-center gap-2 rounded-[16px] bg-white px-4 py-3">
          <span className="text-[15px] text-[#61686B]">{C.signingInAs}</span>
          <Avatar name={actor.displayName} photoUrl={account?.photoUrl} size={24} />
          <span className="text-[15px] text-[#1D2124]"><strong>{actor.displayName}</strong> · {ROLE_LABEL[role]}</span>
        </div>
        <AllowForm clientKey={key as 'claude' | 'chatgpt' | 'other'} name={name} role={role} stepsUrl={back} />
      </div>
    </EmeraldPage>
  )
}
