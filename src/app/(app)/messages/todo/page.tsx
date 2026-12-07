import { EpBack } from '@/components/emerald/controls'
import { EmeraldPage } from '@/components/emerald/page'
import { TodoThreadView } from '@/components/todo/todo-thread'
import { TODO_WEB_COPY as C } from '@/lib/format'
import { viewerTimeZone } from '@/lib/viewer-time-zone'
import { requireOnboarded } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'

export default async function TodoPage() {
  const actor = await requireOnboarded()
  const [thread, timeZone] = await Promise.all([runAs(actor)('todo.thread', {}), viewerTimeZone()])
  return (
    <EmeraldPage title={C.title} size="todo" titleSize="default"
      back={<EpBack href="/messages" label={C.back} data-log="todo.back" />}>
      <TodoThreadView thread={thread} timeZone={timeZone} />
    </EmeraldPage>
  )
}
