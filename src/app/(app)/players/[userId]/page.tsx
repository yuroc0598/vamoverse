import { redirect } from 'next/navigation'
import { Avatar } from '@/components/avatar'
import { BackLink } from '@/components/back-to-me'
import { FIND_R4_COPY, playerLine } from '@/lib/find-r4'
import { orNotFound, requireOnboarded } from '@/web/guards'
import { ask } from '@/web/ask'
import { getPerson } from '@/api/sdk.gen'

export const metadata = { title: `${FIND_R4_COPY.title} · Vamoverse` }
export const dynamic = 'force-dynamic'

export default async function PlayerPage({ params }: { params: Promise<{ userId: string }> }) {
  await requireOnboarded()
  const { userId } = await params
  const profile = await orNotFound(ask(getPerson, { path: { userId } }))
  if (profile.target.kind === 'provider' && profile.target.slug) redirect(`/p/${profile.target.slug}`)
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <BackLink href="/find" label={FIND_R4_COPY.title} prefetch={false} />
      <div className="flex items-center gap-4">
        <Avatar name={profile.name} photoUrl={profile.photoUrl} size={72} shape="square" />
        <div className="min-w-0">
          <h1 className="text-xl font-bold leading-tight">{profile.name}</h1>
          <p className="text-sm text-muted-foreground">{playerLine(profile)}</p>
        </div>
      </div>
    </div>
  )
}
