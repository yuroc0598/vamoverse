import { safeFrom } from '@/lib/back'

// Product rule (one source of truth per object): never show a button that
// returns to the screen you came from. The manage pages' message entry opens
// the object's own chat, so it hides when `from` is already that chat.
export const hideMessageGroup = (from: string | undefined | null): boolean => {
  const path = safeFrom(from)
  if (!path) return false
  return path.split('?')[0].split('#')[0].startsWith('/messages/')
}
