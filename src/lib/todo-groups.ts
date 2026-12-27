export type TodoGroupKey = 'reply' | 'pay' | 'confirm' | 'tasks'

export const TODO_GROUP_ORDER: TodoGroupKey[] = ['reply', 'pay', 'confirm', 'tasks']

export const TODO_GROUP_TITLES: Record<TodoGroupKey, string> = {
  reply: 'Needs a reply',
  pay: 'To pay',
  confirm: 'Payments to confirm',
  tasks: 'Tasks',
}

export interface TodoGroupItem {
  id: string
  state: 'done' | 'open'
  kind: string
  group?: string | null
  dueSoon?: boolean | null
  dueAt?: string | Date | null
}

export interface TodoGroup {
  key: TodoGroupKey
  title: string
  items: TodoGroupItem[]
}

const knownGroup = (group: string | null | undefined): TodoGroupKey | null =>
  group === 'reply' || group === 'pay' || group === 'confirm' || group === 'tasks' ? group : null

const dueTime = (item: TodoGroupItem): number | null => {
  if (item.dueAt === null || item.dueAt === undefined) return null
  const time = item.dueAt instanceof Date ? item.dueAt.getTime() : Date.parse(item.dueAt)
  return Number.isNaN(time) ? null : time
}

export function groupTodoItems(items: readonly TodoGroupItem[]): TodoGroup[] {
  const open = items.filter((item) => item.state === 'open')
  if (!open.some((item) => knownGroup(item.group))) return []
  const buckets = new Map<TodoGroupKey, TodoGroupItem[]>()
  for (const item of open) {
    const key = knownGroup(item.group) ?? 'tasks'
    const bucket = buckets.get(key)
    if (bucket) bucket.push(item)
    else buckets.set(key, [item])
  }
  for (const bucket of buckets.values()) {
    bucket.sort((a, b) => {
      const left = dueTime(a)
      const right = dueTime(b)
      if (left === null || right === null) return left === null && right === null ? 0 : left === null ? 1 : -1
      return left - right
    })
  }
  const urgentFirst = [...buckets.keys()].sort((a, b) => {
    const urgentA = buckets.get(a)!.some((item) => item.dueSoon)
    const urgentB = buckets.get(b)!.some((item) => item.dueSoon)
    if (urgentA !== urgentB) return urgentA ? -1 : 1
    return TODO_GROUP_ORDER.indexOf(a) - TODO_GROUP_ORDER.indexOf(b)
  })
  return urgentFirst.map((key) => ({ key, title: TODO_GROUP_TITLES[key], items: buckets.get(key)! }))
}
