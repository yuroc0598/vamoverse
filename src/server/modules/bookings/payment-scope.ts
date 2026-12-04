import type { OfferingKind } from '@/lib/format'

export function isPerLesson(session: { kind: OfferingKind }): boolean {
  return session.kind === 'private' || session.kind === 'hitting'
}
