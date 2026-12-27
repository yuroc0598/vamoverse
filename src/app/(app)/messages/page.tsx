import { ChatList } from '@/components/chat/chat-list'
import { BroadcastPin } from '@/components/chat/broadcast-pin'
import { NewMenu } from '@/components/chat/new-menu'
import { TodoPin } from '@/components/todo/todo-pin'
import { adultGroupsCreationEnabled } from '@/lib/adult-groups-ui'
import { CHAT_LIST_COPY, ME_TABS_COPY } from '@/lib/format'
import { viewerTimeZone } from '@/lib/viewer-time-zone'
import { requireOnboarded } from '@/web/guards'
import { businessNow } from '@/web/config'
import { chatBoundaryOf } from '@/web/boundaries'
import { resolveAuth } from '@/web/session'
import { ask, everything } from '@/web/ask'
import { getCoachSettings, getTodoThread, listConnectionRequests, listThreads } from '@/api/sdk.gen'
import { getBroadcastAudience, listBroadcasts } from '@/lib/chat-actions'

export default async function MessagesPage({ searchParams, activeId = null }: { searchParams: Promise<{ view?: string }>; activeId?: string | null }) {
  const { view } = await searchParams
  const actor = await requireOnboarded()
  const auth = await resolveAuth()
  const chatBoundary = auth?.kind === 'web' ? chatBoundaryOf(auth.authSessionKey) : null
  const requestsView = view === 'requests'
  const session = { 'X-Page-Session': chatBoundary }
  const [threads, requests, timeZone, todo] = await Promise.all([everything(listThreads, { headers: session }), ask(listConnectionRequests), viewerTimeZone(), requestsView ? null : ask(getTodoThread)])
  const cast = !requestsView && actor.providerId ? await Promise.all([
    ask(getBroadcastAudience, { headers: session }).catch(() => null),
    ask(listBroadcasts, { query: { limit: 1 }, headers: session }).catch(() => null),
    ask(getCoachSettings, { headers: session }).catch(() => null),
  ]) : null
  const audience = cast?.[0]
  const last = cast?.[1]?.items[0]
  const settings = cast?.[2]
  const players = Boolean(settings && settings.offersHitting && !settings.offersCoaching)
  const word = players ? 'players' : 'students'
  const showCast = audience && audience.total > 0
  return (
    <ChatList
      threads={threads}
      requests={requests}
      timeZone={timeZone}
      now={businessNow()}
      view={requestsView ? 'requests' : 'chat'}
      chatBoundary={chatBoundary}
      activeId={activeId}
      titleSize={activeId ? 'default' : undefined}
      title={requestsView ? CHAT_LIST_COPY.requests : ME_TABS_COPY.chat}
      actions={requestsView ? undefined : <NewMenu groups={adultGroupsCreationEnabled()} pendingInvitations={requests.incoming.length} />}
      pin={requestsView ? null : (
        <>
          {todo ? <TodoPin pinned={todo.pinned} /> : null}
          {showCast ? <BroadcastPin title={players ? 'All players' : 'All students'} preview={last ? `You: ${last.body}` : `Broadcast to all ${audience.total} ${word}`} /> : null}
        </>
      )}
    />
  )
}
