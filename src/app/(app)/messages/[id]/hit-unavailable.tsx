import { BackLink } from '@/components/back-to-me'
import { CHAT_SEARCH_COPY as C } from '@/lib/chat-search'

export function HitUnavailable({ threadId }: { threadId: string }) {
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <BackLink href={`/messages/${threadId}`} label={C.back} prefetch={false} />
      <p role="alert" className="px-1 text-sm">{C.hitUnavailable}</p>
    </div>
  )
}
