import { ME_TABS_COPY as T } from '@/lib/format'
import { unreadCount } from '../messaging/messages'
import { maybeOne, type Db } from '../../db'
import { todoList } from '../calendar/todo-list'
import type { Actor } from './accounts'

type TabKey = 'calendar' | 'chat' | 'find' | 'me'

const PATHS: Record<TabKey, string> = { calendar: '/calendar', chat: '/messages', find: '/find', me: '/me' }

export async function iconCounts(db: Db, actor: Actor): Promise<{ todo: number; chat: number; total: number }> {
  const [chat, todo] = await Promise.all([unreadCount(db, actor.userId), todoList(db, actor).then((list) => list.badge)])
  return { todo, chat, total: todo + chat }
}

export async function appLayout(db: Db, actor: Actor) {
  const provider = actor.providerId
    ? await maybeOne<{ coaching: boolean; hitting: boolean }>(db, `SELECT offers_coaching AS coaching, offers_hitting AS hitting FROM providers WHERE id = $1`, [actor.providerId])
    : null
  const { todo, chat: unread, total: iconCount } = await iconCounts(db, actor)
  const keys: TabKey[] = ['calendar', 'chat', 'find', 'me']
  const badge = (key: TabKey) => (key === 'calendar' && todo ? todo : key === 'chat' && unread ? unread : null)
  const add = provider?.coaching
    ? [{ key: 'lesson', label: T.lesson, path: '/offerings/new' }, { key: 'camp', label: T.camp, path: '/events/new' }]
    : provider?.hitting ? [{ key: 'lesson', label: T.lesson, path: '/offerings/new?kind=hitting' }] : []
  return { tabs: keys.map((key) => ({ key, label: T[key], path: PATHS[key], badge: badge(key) })), add, iconCount }
}
