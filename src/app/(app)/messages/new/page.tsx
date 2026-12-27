import { EpBack } from '@/components/emerald/controls'
import { EmeraldPage } from '@/components/emerald/page'
import { ME_TABS_COPY, NEW_CHAT_COPY } from '@/lib/format'
import { requireOnboarded } from '@/web/guards'
import { chatBoundaryOf } from '@/web/boundaries'
import { resolveAuth } from '@/web/session'
import { ask } from '@/web/ask'
import { getCoachSettings, listChatContacts } from '@/api/sdk.gen'
import { NewChat } from './new-chat'

export default async function NewChatPage() {
  const actor = await requireOnboarded()
  const auth = await resolveAuth()
  const chatBoundary = auth?.kind === 'web' ? chatBoundaryOf(auth.authSessionKey) : null
  const contacts = await ask(listChatContacts, { headers: { 'X-Page-Session': chatBoundary } })
  const settings = actor.providerId ? await ask(getCoachSettings, { headers: { 'X-Page-Session': chatBoundary } }).catch(() => null) : null
  const hideStudent = Boolean(settings && settings.offersHitting && !settings.offersCoaching)
  return (
    <EmeraldPage title={NEW_CHAT_COPY.title} size="default" titleSize="default" back={<EpBack href="/messages" label={ME_TABS_COPY.chat} />}>
      <NewChat contacts={contacts} hideStudent={hideStudent} chatBoundary={chatBoundary} />
    </EmeraldPage>
  )
}
