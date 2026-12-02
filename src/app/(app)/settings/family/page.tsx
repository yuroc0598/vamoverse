import { Section } from '@/components/page'
import { PlayerProfileForm } from '@/components/player-profile-form'
import { requireOnboarded } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'
import { AddJuniorForm, RemoveJuniorButton } from './family-forms'
import { safeNext } from '@/lib/navigation'
import { ME_COPY } from '@/lib/format'
import { PhotoButton } from '@/components/photo-sheet'

export default async function FamilySettingsPage({ searchParams }: { searchParams: Promise<{ welcome?: string; next?: string }> }) {
  const actor = await requireOnboarded()
  const juniors = (await runAs(actor)('family.list', {})).filter((p) => p.guardianUserId)
  const { welcome, next: rawNext } = await searchParams
  const next = rawNext ? safeNext(rawNext) : null
  return (
    <>
      <h1 className="px-1 text-2xl font-bold">{ME_COPY.family}</h1>
      {welcome && <p className="rounded-xl bg-green-50 p-4 text-sm text-green-900">You’re in. Add your juniors so you can book for them.</p>}
      {juniors.map((junior) => (
        <Section key={junior.id} id={junior.id} className="scroll-mt-20" title={junior.displayName} actions={<RemoveJuniorButton playerId={junior.id} name={junior.displayName} upcomingCount={junior.upcomingCount} settling={junior.settling} />}>
          <div className="mb-4"><PhotoButton name={junior.displayName} photoUrl={junior.photoUrl} playerId={junior.id} size={56} /></div>
          <PlayerProfileForm player={junior} showName next={next} />
        </Section>
      ))}
      <Section id="add" className="scroll-mt-20" title="Add a junior" description="Juniors don’t get their own login. You book, pay, and receive every message for them.">
        <AddJuniorForm next={next} />
      </Section>
    </>
  )
}
