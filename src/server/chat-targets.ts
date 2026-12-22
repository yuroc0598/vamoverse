import type { ProviderActor } from '@/server/commands/define'
import { runAs } from '@/server/commands/run'
import type { InviteTarget } from '@/components/chat/invite-to'

export async function inviteTargets(actor: ProviderActor): Promise<InviteTarget[]> {
  const { current } = await runAs(actor)('offerings.all', { kind: 'lessons' })
  return current
    .filter((i) => i.type === 'event' || i.kind === 'group')
    .map((i) => ({ key: `${i.type}:${i.id}`, title: i.title, detail: i.summary, kind: i.type === 'event' ? (i.kind === 'match' ? 'tournament' : 'camp') : 'group', target: i.type === 'event' ? { eventId: i.id } : { offeringId: i.id } }))
}
