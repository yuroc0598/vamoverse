import { redirect } from 'next/navigation'
import { CenteredPage } from '@/components/brand'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import Link from 'next/link'
import { getBooking, getSeries, getSession, listPlayers } from '@/api/sdk.gen'
import { BACK_COPY, LEVEL_GATE_COPY } from '@/lib/format'
import { levelGateLine, parseLevelRef } from '@/lib/level-gate'
import { safeNext } from '@/lib/navigation'
import { ask } from '@/web/ask'
import { requireSignedIn } from '@/web/guards'
import { LevelStep } from './level-step'

export const metadata = { title: 'Your level · Vamoverse' }

async function classLine(next: string): Promise<string | null> {
  const ref = parseLevelRef(next)
  if (!ref) return null
  try {
    if (ref.kind === 'series') {
      const view = await ask(getSeries, { path: { offeringId: ref.id } })
      const first = view.sessions[0]
      return levelGateLine(view.series.title, first?.levelSystem ?? null, first?.levelMin ?? null, first?.levelMax ?? null, first?.levelTiers ?? null)
    }
    const entity = ref.kind === 'session'
      ? (await ask(getSession, { path: { sessionId: ref.id } })).session
      : (await ask(getBooking, { path: { bookingId: ref.id }, headers: ref.token ? { 'X-Link-Token': ref.token } : {} })).session
    return levelGateLine(entity.title, entity.levelSystem, entity.levelMin, entity.levelMax, entity.levelTiers)
  } catch {
    return null
  }
}

const ownLevelMissing = async (playerId: string): Promise<boolean> => (await ask(listPlayers, {})).items.some((p) => p.id === playerId && p.needsRatingOrTier)

export default async function LevelPage({ searchParams }: { searchParams: Promise<{ next?: string; add?: string }> }) {
  const actor = await requireSignedIn()
  const { next: wanted, add } = await searchParams
  const next = safeNext(wanted)
  const adding = add === '1'
  if (!actor.onboarded) redirect(`/onboarding?next=${encodeURIComponent(next)}`)
  if (!actor.needsRatingOrTier && !(adding && await ownLevelMissing(actor.playerId))) redirect(next)
  const why = (await classLine(next)) ?? LEVEL_GATE_COPY.why
  return (
    <CenteredPage>
      <Card>
        <CardHeader>
          <CardTitle>{LEVEL_GATE_COPY.title}</CardTitle>
          <CardDescription>{why}</CardDescription>
        </CardHeader>
        <CardContent>
          <LevelStep next={next} canSkip={actor.canSkipLevel && actor.needsRatingOrTier} />
          {adding && <Link href={next} className="mt-2 flex min-h-11 items-center justify-center text-sm underline">{BACK_COPY.back}</Link>}
        </CardContent>
      </Card>
    </CenteredPage>
  )
}
