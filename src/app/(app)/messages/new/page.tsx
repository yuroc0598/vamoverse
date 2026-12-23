import { BackLink } from '@/components/back-to-me'
import { ME_TABS_COPY, NEW_CHAT_COPY } from '@/lib/format'
import { requireOnboarded } from '@/web/guards'
import { chatBoundaryOf } from '@/web/boundaries'
import { resolveAuth } from '@/web/session'
import { ask } from '@/web/ask'
import { listChatContacts } from '@/api/sdk.gen'
import { NewChat } from './new-chat'

export default async function NewChatPage() {
  await requireOnboarded()
  const auth = await resolveAuth()
  const chatBoundary = auth?.kind === 'web' ? chatBoundaryOf(auth.authSessionKey) : null
  const contacts = await ask(listChatContacts, { headers: { 'X-Page-Session': chatBoundary } })
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <BackLink href="/messages" label={ME_TABS_COPY.chat} />
      <h1 className="px-1 text-2xl font-bold">{NEW_CHAT_COPY.title}</h1>
      <NewChat contacts={contacts} />
    </div>
  )
}
