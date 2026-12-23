import { ChatList } from '@/components/chat/chat-list'
import { NewMenu } from '@/components/chat/new-menu'
import { TodoPin } from '@/components/todo/todo-pin'
import { adultGroupsCreationEnabled } from '@/lib/adult-groups-ui'
import { CHAT_LIST_COPY, ME_TABS_COPY } from '@/lib/format'
import { viewerTimeZone } from '@/lib/viewer-time-zone'
import { requireOnboarded } from '@/web/guards'
import { chatBoundaryOf } from '@/web/boundaries'
import { resolveAuth } from '@/web/session'
import { ask, everything } from '@/web/ask'
import { getTodoThread, listConnectionRequests, listThreads } from '@/api/sdk.gen'

export default async function MessagesPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const { view } = await searchParams
  await requireOnboarded()
  const auth = await resolveAuth()
  const chatBoundary = auth?.kind === 'web' ? chatBoundaryOf(auth.authSessionKey) : null
  const requestsView = view === 'requests'
  const [threads, requests, timeZone, todo] = await Promise.all([everything(listThreads, { headers: { 'X-Page-Session': chatBoundary } }), ask(listConnectionRequests), viewerTimeZone(), requestsView ? null : ask(getTodoThread)])
  return (
    <ChatList
      threads={threads}
      requests={requests}
      timeZone={timeZone}
      view={requestsView ? 'requests' : 'chat'}
      chatBoundary={chatBoundary}
      title={requestsView ? CHAT_LIST_COPY.requests : ME_TABS_COPY.chat}
      actions={requestsView ? undefined : <NewMenu groups={adultGroupsCreationEnabled()} pendingInvitations={requests.incoming.length} />}
      pin={todo ? <TodoPin pinned={todo.pinned} /> : null}
    />
  )
}
