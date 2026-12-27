import { ME_LISTS_COPY, ME_TABS_COPY } from '@/lib/format'
import { EpBarBack, EmeraldPage } from '@/components/emerald/page'
import { orderRoster, rosterFact, type RosterEntry } from '@/lib/roster-order'
import { requireProviderPage } from '@/web/guards'
import { ask, everything } from '@/web/ask'
import { getCoachLessonRequest, getCoachSettings, listClients, listWaitingForLessons } from '@/api/sdk.gen'
import { StudentList } from './student-list'
import type { WaitingPerson } from './waiting-list'

export default async function StudentsPage({ searchParams }: { searchParams?: Promise<{ q?: string | string[] }> } = {}) {
  await requireProviderPage()
  const { q } = await (searchParams ?? Promise.resolve({} as { q?: string | string[] }))
  const initialQ = Array.isArray(q) ? q[0] ?? '' : q ?? ''
  const [clients, settings] = await Promise.all([
    everything(listClients, { query: { booked: true, includeArchived: true } }),
    ask(getCoachSettings),
  ])
  const hitter = !settings.offersCoaching
  const waiting: WaitingPerson[] = await ask(listWaitingForLessons, {}).then(async (rows) => {
    const kinds = await Promise.all(rows.items.map((r) => ask(getCoachLessonRequest, { path: { requestId: r.requestId } }).then((c) => c.kind, (): 'private' | 'hitting' => (hitter ? 'hitting' : 'private'))))
    return rows.items.map((r, i) => ({
      requestId: r.requestId, playerId: r.playerId, name: r.name, photoUrl: r.photoUrl, sub: r.sub, position: r.position,
      kind: kinds[i] === 'hitting' ? 'hitting' : 'private',
    }))
  }, () => [])
  const entries: (RosterEntry & { contactName: string; searchUsername: string; photoUrl: string | null; kinds: string[] })[] = clients.map((c) => ({
    playerId: c.playerId, name: c.playerName, status: c.status,
    nextAt: c.nextSessionAt?.toISOString() ?? null,
    lastAt: c.lastSessionAt?.toISOString() ?? null,
    contactName: c.contactName, searchUsername: c.contactUsername, photoUrl: c.photoUrl,
    kinds: [...c.kinds],
  }))
  const copy = { next: ME_LISTS_COPY.nextLesson, last: hitter ? ME_LISTS_COPY.lastSession : ME_LISTS_COPY.lastLesson }
  const people = orderRoster(entries).map((e) => ({
    playerId: e.playerId, name: e.name, contactName: e.contactName, searchUsername: e.searchUsername,
    fact: rosterFact(e, settings.timezone, copy), photoUrl: e.photoUrl, kinds: e.kinds,
  }))
  const title = hitter ? ME_LISTS_COPY.players : ME_LISTS_COPY.students
  return (
    <EmeraldPage tone="bar" title={title} back={<EpBarBack href="/me" label={ME_TABS_COPY.me} />}>
      <StudentList title={title} hitter={hitter} people={people} waiting={waiting} initialQ={initialQ} />
    </EmeraldPage>
  )
}
