import { SESSION_CHILD_COPY } from '@/lib/format'

export function childBookedLabel(mineChild: unknown): string | null {
  if (!mineChild || typeof mineChild !== 'object') return null
  const { firstName } = mineChild as { firstName?: unknown }
  if (typeof firstName !== 'string' || !firstName.trim()) return null
  const name = firstName.trim()
  return SESSION_CHILD_COPY.booked.replace(/\{name\}/g, () => name)
}
