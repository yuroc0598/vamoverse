import Link from 'next/link'
import { EmptyState, PageHeader, Section } from '@/components/page'
import { ShareButton } from '@/components/share-button'
import { StartThreadButton } from '@/components/start-thread-button'
import { notPaidAmount } from '@/lib/format'
import { formatDateTime } from '@/lib/time'
import { requireProviderPage } from '@/web/guards'
import { ask, everything } from '@/web/ask'
import { getCoachSettings, listClientInvites, listClients, searchClients } from '@/api/sdk.gen'
import { appUrl } from '@/web/config'
import { ClientNotes, ImportContacts, InviteRow } from './crew-forms'

export default async function CrewPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  await requireProviderPage()
  const q = (await searchParams).q
  const [clients, invites, settings] = await Promise.all([
    q ? everything(searchClients, { body: { search: q } }) : everything(listClients, {}),
    ask(listClientInvites).then((answer) => answer.items),
    ask(getCoachSettings),
  ])
  const joinUrl = `${appUrl()}/p/${settings.slug}`
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageHeader title="Students" description="Everyone you teach, in one place." actions={<ShareButton title={`Book with ${settings.displayName}`} url={joinUrl} />} />
      <form className="flex gap-2" role="search">
        <label htmlFor="crew-search" className="sr-only">Search students</label>
        <input id="crew-search" name="q" defaultValue={q} placeholder="Search by name" className="h-11 flex-1 rounded-xl border px-4 text-sm" />
      </form>
      {clients.length === 0 ? (
        <EmptyState title={q ? 'No matches' : 'No students yet'} description={q ? undefined : 'Invite your students below or share your page link. Anyone who books or joins is added automatically.'} />
      ) : (
        <ul className="divide-y rounded-2xl border bg-white">
          {clients.map((c) => (
            <li key={c.playerId} className="p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <Link href={`/crew/${c.playerId}`} className="font-medium hover:underline">{c.whoText}</Link>
                  <div className="text-xs text-muted-foreground">
                    {c.upcomingText}
                    {c.lastSessionAt && ` · last played ${formatDateTime(c.lastSessionAt, settings.timezone, { hour: undefined, minute: undefined })}`}
                    {c.owedCents > 0 && <span className="text-red-700"> · {notPaidAmount(c.owedCents)}</span>}
                  </div>
                </div>
                <StartThreadButton target={{ playerId: c.playerId }} variant="ghost" />
              </div>
              <ClientNotes playerId={c.playerId} notes={c.notes ?? ''} />
            </li>
          ))}
        </ul>
      )}
      {invites.length > 0 && (
        <Section title={`Not joined yet (${invites.length})`} description="Tap Text or Email to send the invite from your own phone. They show up here once they join or book.">
          <ul className="divide-y rounded-xl border">
            {invites.map((invite) => <InviteRow key={invite.id} invite={invite} />)}
          </ul>
        </Section>
      )}
      <Section title="Invite students" description="Paste from a spreadsheet or your contacts: one person per line with a name and an email or mobile number.">
        <ImportContacts />
      </Section>
    </div>
  )
}
