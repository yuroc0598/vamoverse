import { firstName } from '@/lib/move-format'

const ENTERED = ['held', 'confirmed', 'waitlisted', 'offered']
const DROPPED_OUT = ['cancelled', 'late_cancelled']

type Entry = { playerId: string | null; status: string }

export function pickedOf(query: { players?: unknown; nopick?: unknown }, entries: Entry[]): string[] {
  const named = typeof query.players === 'string' ? query.players.split(',').filter(Boolean) : []
  const invited = query.nopick === '1' ? [] : entries.flatMap((entry) => entry.status === 'invited' && entry.playerId ? [entry.playerId] : [])
  return [...new Set([...named, ...invited])]
}

export function signUpLinkOf(
  family: { id: string; displayName: string; age: number | null; state: string; options: { eligible: boolean }[] }[],
  entries: Entry[],
  camp: { ageMin: number | null; ageMax: number | null },
  eventId: string,
): { text: string; href: string } | null {
  const has = (playerId: string, statuses: string[]) => entries.some((entry) => entry.playerId === playerId && statuses.includes(entry.status))
  const open = family.filter((m) =>
    m.state === 'pick' &&
    m.options.some((o) => o.eligible) &&
    !has(m.id, ENTERED) &&
    (camp.ageMin == null || m.age == null || m.age >= camp.ageMin) &&
    (camp.ageMax == null || m.age == null || m.age <= camp.ageMax))
  if (open.length === 0) return null
  if (open.length === 1 && has(open[0].id, DROPPED_OUT)) return { text: `Sign up ${firstName(open[0].displayName)}`, href: `/e/${eventId}?players=${open[0].id}&nopick=1` }
  return { text: 'Sign up another child', href: `/e/${eventId}?nopick=1` }
}
