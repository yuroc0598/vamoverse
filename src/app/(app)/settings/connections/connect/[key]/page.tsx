import Link from 'next/link'
import { EmeraldPage, EpBarBack } from '@/components/emerald/page'
import { CONNECTOR_COPY as C } from '@/lib/format'
import { agentName } from '@/lib/agent-display'
import { requireOnboarded } from '@/web/guards'
import { ask } from '@/web/ask'
import { notFound } from 'next/navigation'
import { connectorEnabled } from '@/web/config'
import { listAvailableAgents } from '@/api/sdk.gen'
import { CopyAddress } from './copy-address'

const STEPS: Record<string, { steps: [string, string, string]; below: string }> = {
  claude: { steps: [C.step1claude, C.step2claude, C.step3claude], below: C.belowclaude },
  chatgpt: { steps: [C.step1chatgpt, C.step2chatgpt, C.step3chatgpt], below: C.belowchatgpt },
  other: { steps: [C.step1other, C.step2other, C.step3other], below: C.belowother },
}

export default async function ConnectAgentPage({ params }: { params: Promise<{ key: string }> }) {
  if (!connectorEnabled()) notFound()
  await requireOnboarded()
  const { key } = await params
  const content = STEPS[key]
  if (!content) notFound()
  const { items } = await ask(listAvailableAgents, {})
  const client = items.find((c) => c.key === key)
  if (!client) notFound()
  const name = agentName(client.key, client.name)
  return (
    <EmeraldPage title={key === 'other' ? name : C.connectTitle.replace('{name}', name)} tone="bar"
      back={<EpBarBack href="/settings/connections" label={C.listTitle} />}>
      <div className="space-y-3">
        {content.steps.map((text, i) => (
          <div key={text} className="flex items-start gap-3 rounded-[16px] bg-white p-4">
            <span aria-hidden="true" className="flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-full bg-[#4F7463] text-[15px] font-semibold text-white">{i + 1}</span>
            <p className="text-[15px] text-[#1D2124]">{text}</p>
          </div>
        ))}
        <CopyAddress url={client.mcpUrl} />
        <p className="text-[15px] text-[#61686B]">{content.below}</p>
        <Link href={`/settings/connections/connect/${key}/allow`} data-log="agent.nextAllow"
          className="flex h-[48px] w-full items-center justify-center rounded-[14px] bg-[#426D57] text-[17px] font-semibold text-white">
          {C.nextSignInAllow}
        </Link>
      </div>
    </EmeraldPage>
  )
}
