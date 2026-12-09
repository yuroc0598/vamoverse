import { ME_TABS_COPY as T } from '@/lib/format'
import { maybeOne, type Db } from '../../db'
import { chatBadgeOf } from '../calendar/todo-thread'
import type { Actor } from './accounts'

type TabKey = 'calendar' | 'chat' | 'find' | 'me'

const PATHS: Record<TabKey, string> = { calendar: '/calendar', chat: '/messages', find: '/find', me: '/me' }

export async function iconCounts(db: Db, actor: Actor, at?: Date | null): Promise<{ todo: number; chat: number; total: number }> {
  const { unread, todo, total } = await chatBadgeOf(db, actor, at)
  return { todo, chat: unread, total }
}

export async function appLayout(db: Db, actor: Actor, at?: Date | null) {
  const provider = actor.providerId
    ? await maybeOne<{ coaching: boolean; hitting: boolean }>(db, `SELECT offers_coaching AS coaching, offers_hitting AS hitting FROM providers WHERE id = $1`, [actor.providerId])
    : null
  const chatBadge = await chatBadgeOf(db, actor, at)
  const keys: TabKey[] = ['calendar', 'chat', 'find', 'me']
  const badge = (key: TabKey) => (key === 'chat' && chatBadge.total ? chatBadge.total : null)
  const add = provider?.coaching
    ? [{ key: 'lesson', label: T.lesson, path: '/offerings/new' }, { key: 'camp', label: T.camp, path: '/events/new' }]
    : provider?.hitting ? [{ key: 'lesson', label: T.lesson, path: '/offerings/new?kind=hitting' }] : []
  return { tabs: keys.map((key) => ({ key, label: T[key], path: PATHS[key], badge: badge(key) })), add, iconCount: chatBadge.total, chatBadge }
}
