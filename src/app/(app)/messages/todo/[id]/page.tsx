import { EpBack } from '@/components/emerald/controls'
import { EmeraldPage } from '@/components/emerald/page'
import { EP } from '@/components/emerald/styles'
import { TodoDetail } from '@/components/todo/todo-detail'
import { TODO_WEB_COPY as C } from '@/lib/format'
import { cn } from '@/lib/utils'
import { requireOnboarded } from '@/web/guards'
import { ask } from '@/web/ask'
import { getTodoItem } from '@/api/sdk.gen'

export default async function TodoItemPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  await requireOnboarded()
  const item = await ask(getTodoItem, { path: { itemId: decodeURIComponent(id) } }).catch(() => null)
  return (
    <EmeraldPage title={C.detailsTitle} size="todo" titleSize="default"
      back={<EpBack href="/messages/todo" label={C.back} data-log="todo.detailBack" />}>
      {item ? <TodoDetail item={item} /> : <p className={cn('px-1 py-6 text-[15px]', EP.text.secondary)}>{C.unavailable}</p>}
    </EmeraldPage>
  )
}
