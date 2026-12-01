import { redirect } from 'next/navigation'
import { CenteredPage } from '@/components/brand'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { LEVEL_GATE_COPY } from '@/lib/format'
import { safeNext } from '@/lib/navigation'
import { requireSignedIn } from '@/server/auth/guards'
import { LevelStep } from './level-step'

export const metadata = { title: 'Your level · Vamoverse' }

export default async function LevelPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const actor = await requireSignedIn()
  const next = safeNext((await searchParams).next)
  if (!actor.onboarded) redirect(`/onboarding?next=${encodeURIComponent(next)}`)
  if (!actor.needsRatingOrTier) redirect(next)
  return (
    <CenteredPage>
      <Card>
        <CardHeader>
          <CardTitle>{LEVEL_GATE_COPY.title}</CardTitle>
          <CardDescription>{LEVEL_GATE_COPY.why}</CardDescription>
        </CardHeader>
        <CardContent>
          <LevelStep next={next} canSkip={actor.canSkipLevel} />
        </CardContent>
      </Card>
    </CenteredPage>
  )
}
