import { redirect } from 'next/navigation'
import { cookies } from 'next/headers'
import { formatPhone } from '@/lib/phone'
import { safeNext } from '@/lib/navigation'
import { currentActor } from '@/web/session'
import { webCookieName } from '@/web/cookies'
import { devCodes } from '@/web/config'
import { settingsBoundary } from '@/app/(app)/settings/boundary'
import { ChoosePassword } from './choose-password'
import { LoginForm } from './login-form'

export const metadata = { title: 'Sign in · Vamoverse' }

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const params = await searchParams
  const next = safeNext(params.next, '/messages')
  const actor = await currentActor()
  if (actor && actor.next === 'setup') redirect(`/onboarding?next=${encodeURIComponent(next)}`)
  if (actor && actor.next === 'done') redirect(next)
  const choosing = actor !== null && actor.next === 'setPassword' && !actor.resettingPassword
  const ended = !actor && Boolean((await cookies()).get(webCookieName())?.value)
  return (
    <main>
      {choosing ? <ChoosePassword userId={actor.userId} phoneText={formatPhone(actor.phone) ?? ''} boundary={await settingsBoundary()} next={next} /> : <LoginForm next={next} dev={devCodes()} ended={ended} />}
    </main>
  )
}
