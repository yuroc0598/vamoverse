import { BackLink } from '@/components/back-to-me'
import { ME_TABS_COPY, NEW_CHAT_COPY } from '@/lib/format'
import { requireOnboarded } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'
import { NewChat } from './new-chat'

export default async function NewChatPage() {
  const actor = await requireOnboarded()
  const contacts = await runAs(actor)('messages.contacts', {})
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <BackLink href="/messages" label={ME_TABS_COPY.chat} />
      <h1 className="px-1 text-2xl font-bold">{NEW_CHAT_COPY.title}</h1>
      <NewChat contacts={contacts} />
    </div>
  )
}
