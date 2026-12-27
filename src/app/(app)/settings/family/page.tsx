import { familyReturnTarget } from '@/lib/family-hub'
import { safeNext } from '@/lib/navigation'
import { chatBoundaryOf } from '@/web/boundaries'
import { requireOnboarded } from '@/web/guards'
import { resolveAuth } from '@/web/session'
import { ask } from '@/web/ask'
import { listPlayers } from '@/api/sdk.gen'
import { FamilyHub } from './family-hub'
import type { Junior } from './kid-values'

export const dynamic = 'force-dynamic'

export default async function FamilySettingsPage({ searchParams }: { searchParams: Promise<{ welcome?: string; next?: string; from?: string }> }) {
  await requireOnboarded()
  const auth = await resolveAuth()
  const juniors = (await ask(listPlayers, {})).items.filter((player) => player.guardianUserId) as Junior[]
  const { welcome, next: rawNext, from } = await searchParams
  const next = rawNext ? safeNext(rawNext) : null
  return <FamilyHub key={auth ? chatBoundaryOf(auth.authSessionKey) : 'signed-out'} kids={juniors} next={next} welcome={Boolean(welcome)} returnTo={familyReturnTarget(from)} />
}
