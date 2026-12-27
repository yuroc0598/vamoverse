import { redirect } from 'next/navigation'
import { safeNext } from '@/lib/navigation'
import { requireSignedIn } from '@/web/guards'
import { ask } from '@/web/ask'
import { getAccount, getMePage, listPlayers } from '@/api/sdk.gen'
import type { SetupStepKey } from '@/lib/setup-draft'
import { SetupFlow } from './setup-flow'

export const metadata = { title: 'Welcome · Vamoverse' }

const STEPS: SetupStepKey[] = ['roles', 'about', 'kids', 'goals', 'next']

export default async function OnboardingPage({ searchParams }: { searchParams: Promise<{ next?: string; step?: string }> }) {
  const actor = await requireSignedIn()
  const query = await searchParams
  const next = safeNext(query.next)
  const finished = query.step === 'next'
  if (actor.onboarded && !actor.setupOpen && !finished) redirect(next)
  const [account, page, family] = await Promise.all([
    ask(getAccount, {}).catch(() => null),
    ask(getMePage, {}).catch(() => null),
    ask(listPlayers, {}).then((list) => list.items).catch(() => []),
  ])
  if (!finished && page?.setup?.step === 'offerings') redirect('/settings/business?welcome=1')
  const wanted = query.step && (STEPS as string[]).includes(query.step) ? (query.step as SetupStepKey) : null
  const resumed = page?.setup?.step && (STEPS as string[]).includes(page.setup.step) ? (page.setup.step as SetupStepKey) : null
  const step = wanted ?? resumed ?? 'roles'
  const children = family.filter((one) => one.guardianUserId === actor.userId)
  return (
    <SetupFlow step={step} userId={actor.userId} open={actor.onboarded} childNames={children.map((one) => one.displayName)}
      defaultName={account?.displayName || actor.displayName} defaultCity={account?.city ?? ''} setupData={actor.setupData} exitTo={query.next ? next : null} />
  )
}
