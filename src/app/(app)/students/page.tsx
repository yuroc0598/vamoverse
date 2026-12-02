import { ME_LISTS_COPY } from '@/lib/format'
import { requireProviderPage } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'
import { StudentList } from './student-list'

export default async function StudentsPage() {
  const actor = await requireProviderPage()
  const run = runAs(actor)
  const [clients, settings] = await Promise.all([run('clients.list', { booked: true, includeArchived: true }), run('provider.settings', {})])
  const people = clients.map((c) => ({
    playerId: c.playerId, name: c.playerName, contactName: c.contactName, username: c.junior ? null : c.contactUsername,
    detail: (c.junior
      ? [c.age !== null ? String(c.age) : null, c.ratingText, ME_LISTS_COPY.parent.replace('{name}', c.contactName)]
      : [`@${c.contactUsername}`, c.ratingText]).filter(Boolean).join(' · '),
    searchUsername: c.contactUsername, current: c.upcoming > 0, photoUrl: c.photoUrl,
  }))
  return <StudentList title={settings.offersCoaching ? ME_LISTS_COPY.students : ME_LISTS_COPY.players} people={people} />
}
