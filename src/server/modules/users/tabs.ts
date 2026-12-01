import { ME_TABS_COPY as T } from '@/lib/format'
import { maybeOne, type Db } from '../../db'
import { todoList } from '../calendar/todo-list'
import type { Actor } from './accounts'

type TabKey = 'calendar' | 'students' | 'chat' | 'find' | 'me'

const PATHS: Record<TabKey, string> = { calendar: '/calendar', students: '/crew', chat: '/messages', find: '/find', me: '/settings' }

export async function appLayout(db: Db, actor: Actor) {
  const provider = actor.providerId
    ? await maybeOne<{ coaching: boolean; hitting: boolean }>(db, `SELECT offers_coaching AS coaching, offers_hitting AS hitting FROM providers WHERE id = $1`, [actor.providerId])
    : null
  const unread = (await maybeOne<{ n: number }>(db,
    `SELECT count(*)::int AS n FROM messages m JOIN conversation_members cm ON cm.conversation_id = m.conversation_id AND cm.user_id = $1
     WHERE m.sender_user_id <> $1 AND m.created_at > COALESCE(cm.last_read_at, 'epoch')`, [actor.userId]))?.n ?? 0
  const todo = (await todoList(db, actor)).badge
  const keys: TabKey[] = provider?.coaching ? ['calendar', 'students', 'chat', 'find', 'me'] : ['calendar', 'find', 'chat', 'me']
  const badge = (key: TabKey) => (key === 'calendar' && todo ? todo : key === 'chat' && unread ? unread : null)
  const add = provider?.coaching
    ? [{ key: 'lesson', label: T.lesson, path: '/offerings/new' }, { key: 'camp', label: T.camp, path: '/events/new' }]
    : provider?.hitting ? [{ key: 'lesson', label: T.lesson, path: '/offerings/new?kind=hitting' }] : []
  return { tabs: keys.map((key) => ({ key, label: T[key], path: PATHS[key], badge: badge(key) })), add }
}
