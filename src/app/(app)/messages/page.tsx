import { ChatList } from '@/components/chat/chat-list'
import { NewMenu } from '@/components/chat/new-menu'
import { TodoPin } from '@/components/todo/todo-pin'
import { adultGroupsCreationEnabled } from '@/lib/adult-groups-ui'
import { CHAT_LIST_COPY, ME_TABS_COPY } from '@/lib/format'
import { viewerTimeZone } from '@/lib/viewer-time-zone'
import { requireOnboarded } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'

export default async function MessagesPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const { view } = await searchParams
  const actor = await requireOnboarded()
  const run = runAs(actor)
  const requestsView = view === 'requests'
  const [threads, requests, timeZone, todo] = await Promise.all([run('messages.threads', {}), run('connections.requests', {}), viewerTimeZone(), requestsView ? null : run('todo.thread', {})])
  return (
    <ChatList
      threads={threads}
      requests={requests}
      timeZone={timeZone}
      view={requestsView ? 'requests' : 'chat'}
      title={requestsView ? CHAT_LIST_COPY.requests : ME_TABS_COPY.chat}
      actions={requestsView ? undefined : <NewMenu groups={adultGroupsCreationEnabled()} pendingInvitations={requests.incoming.length} />}
      pin={todo ? <TodoPin pinned={todo.pinned} timeZone={timeZone} /> : null}
    />
  )
}
