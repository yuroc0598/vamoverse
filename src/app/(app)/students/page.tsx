import { ME_LISTS_COPY } from '@/lib/format'
import { orderRoster, rosterFact, type RosterEntry } from '@/lib/roster-order'
import { requireProviderPage } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'
import { StudentList } from './student-list'

export default async function StudentsPage() {
  const actor = await requireProviderPage()
  const run = runAs(actor)
  const [clients, settings] = await Promise.all([run('clients.list', { booked: true, includeArchived: true }), run('provider.settings', {})])
  const entries: (RosterEntry & { contactName: string; searchUsername: string; photoUrl: string | null; kinds: string[] })[] = clients.map((c) => ({
    playerId: c.playerId, name: c.playerName, status: c.status,
    nextAt: c.nextSessionAt ? new Date(c.nextSessionAt).toISOString() : null,
    lastAt: c.lastSessionAt ? new Date(c.lastSessionAt).toISOString() : null,
    contactName: c.contactName, searchUsername: c.contactUsername, photoUrl: c.photoUrl,
    kinds: (c as { kinds?: string[] }).kinds ?? [],
  }))
  const copy = { next: ME_LISTS_COPY.nextLesson, last: ME_LISTS_COPY.lastLesson }
  const people = orderRoster(entries).map((e) => ({
    playerId: e.playerId, name: e.name, contactName: e.contactName, searchUsername: e.searchUsername,
    fact: rosterFact(e, settings.timezone, copy), photoUrl: e.photoUrl, kinds: e.kinds,
  }))
  const hitter = !settings.offersCoaching
  return <StudentList title={hitter ? ME_LISTS_COPY.players : ME_LISTS_COPY.students} hitter={hitter} people={people} />
}
