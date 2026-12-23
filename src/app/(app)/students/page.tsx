import { ME_LISTS_COPY } from '@/lib/format'
import { orderRoster, rosterFact, type RosterEntry } from '@/lib/roster-order'
import { requireProviderPage } from '@/web/guards'
import { ask, everything } from '@/web/ask'
import { getCoachSettings, listClients } from '@/api/sdk.gen'
import { StudentList } from './student-list'

export default async function StudentsPage() {
  await requireProviderPage()
  const [clients, settings] = await Promise.all([
    everything(listClients, { query: { booked: true, includeArchived: true } }),
    ask(getCoachSettings),
  ])
  const entries: (RosterEntry & { contactName: string; searchUsername: string; photoUrl: string | null; kinds: string[] })[] = clients.map((c) => ({
    playerId: c.playerId, name: c.playerName, status: c.status,
    nextAt: c.nextSessionAt?.toISOString() ?? null,
    lastAt: c.lastSessionAt?.toISOString() ?? null,
    contactName: c.contactName, searchUsername: c.contactUsername, photoUrl: c.photoUrl,
    kinds: [...c.kinds],
  }))
  const copy = { next: ME_LISTS_COPY.nextLesson, last: ME_LISTS_COPY.lastLesson }
  const people = orderRoster(entries).map((e) => ({
    playerId: e.playerId, name: e.name, contactName: e.contactName, searchUsername: e.searchUsername,
    fact: rosterFact(e, settings.timezone, copy), photoUrl: e.photoUrl, kinds: e.kinds,
  }))
  const hitter = !settings.offersCoaching
  return <StudentList title={hitter ? ME_LISTS_COPY.players : ME_LISTS_COPY.students} hitter={hitter} people={people} />
}
