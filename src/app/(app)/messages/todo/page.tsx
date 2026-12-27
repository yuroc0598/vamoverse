import { EpBack } from '@/components/emerald/controls'
import { EmeraldPage } from '@/components/emerald/page'
import { TodoThreadView } from '@/components/todo/todo-thread'
import { TODO_WEB_COPY as C } from '@/lib/format'
import { viewerTimeZone } from '@/lib/viewer-time-zone'
import { requireOnboarded } from '@/web/guards'
import { businessNow } from '@/web/config'
import { ask } from '@/web/ask'
import { getTodoThread } from '@/api/sdk.gen'

export default async function TodoPage() {
  const actor = await requireOnboarded()
  const [thread, timeZone] = await Promise.all([ask(getTodoThread, { query: { includeDone: true } } as never), viewerTimeZone()])
  return (
    <EmeraldPage title={C.title} size="todo" titleSize="default"
      back={<EpBack href="/messages" label={C.back} data-log="todo.back" />}>
      <TodoThreadView thread={thread} timeZone={timeZone} now={businessNow()} isCoach={actor.providerId != null} />
    </EmeraldPage>
  )
}
