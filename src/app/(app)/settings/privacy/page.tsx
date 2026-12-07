import { HubBlock, HubItem, SubHeader } from '@/components/hub-rows'
import { SETTINGS_PAGE_COPY as C } from '@/lib/format'
import { privacyItems, settingsOptional } from '@/lib/settings-layout'
import { requireOnboarded } from '@/server/auth/guards'
import { chatBoundaryOf } from '@/server/auth/chat-boundary'
import { resolveAuth } from '@/server/auth/session'
import { runAs } from '@/server/commands/run'
import { FindMeRow } from '../../me/find-me-row'
import { NewGroupNameRow } from '../new-group-name-row'

export default async function PrivacyPage() {
  const actor = await requireOnboarded()
  const run = runAs(actor)
  const [read, auth] = await Promise.all([settingsOptional({ me: async () => ({ groups: [] }), account: () => run('account.get', {}) }), resolveAuth()])
  const boundary = auth?.kind === 'web' && auth.via === 'cookie' ? chatBoundaryOf(auth.authSessionKey) : null
  const items = privacyItems({ ...read, showNameInNewGroups: boundary ? read.showNameInNewGroups : null })
  return (
    <div className="space-y-3">
      <SubHeader href="/settings" back={C.title} title={C.privacy} />
      <section aria-label={C.privacy}>
        <HubBlock>
          {items.map((item, n) => (
            <HubItem key={`privacy:${n}`}>
              {item.kind === 'findMe' ? <FindMeRow value={item.value} />
                : item.kind === 'newGroupName' && boundary ? <NewGroupNameRow key={`${actor.userId}:${boundary}`} value={item.value} viewer={actor.userId} chatBoundary={boundary} /> : null}
            </HubItem>
          ))}
        </HubBlock>
      </section>
    </div>
  )
}
