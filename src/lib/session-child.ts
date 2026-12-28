import { nameList, SESSION_CHILD_COPY, SESSION_MINE_COPY } from '@/lib/format'

export function childFirstName(mineChild: unknown): string | null {
  if (!mineChild || typeof mineChild !== 'object') return null
  const { firstName } = mineChild as { firstName?: unknown }
  if (typeof firstName !== 'string' || !firstName.trim()) return null
  return firstName.trim()
}

export function childBookedLabel(mineChild: unknown): string | null {
  const name = childFirstName(mineChild)
  if (!name) return null
  return SESSION_CHILD_COPY.booked.replace(/\{name\}/g, () => name)
}

export function spotOpenedLabel(children: readonly string[]): string {
  const names = nameList([...new Set(children)])
  return names ? SESSION_CHILD_COPY.offered.replace('{names}', () => names) : SESSION_MINE_COPY.offered
}

export function mineOpenedLabel(session: { mine?: string | null; mineChild?: unknown }): string | null {
  if (session.mine !== 'offered') return null
  const child = childFirstName(session.mineChild)
  return spotOpenedLabel(child ? [child] : [])
}

export function bookedChildName(session: { mine?: string | null; mineChild?: unknown }): string | null {
  return session.mine === 'booked' ? childFirstName(session.mineChild) : null
}
