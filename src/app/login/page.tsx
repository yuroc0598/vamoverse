import { redirect } from 'next/navigation'
import { CenteredPage } from '@/components/brand'
import { Card, CardContent } from '@/components/ui/card'
import { safeNext } from '@/lib/navigation'
import { currentActor } from '@/server/auth/session'
import { devCodes } from '@/server/config'
import { LoginForm } from './login-form'

export const metadata = { title: 'Sign in · Vamoverse' }

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const params = await searchParams
  const next = safeNext(params.next)
  const actor = await currentActor()
  if (actor && actor.next === 'setup') redirect(`/onboarding?next=${encodeURIComponent(next)}`)
  if (actor && actor.next === 'done') redirect(next)
  return (
    <CenteredPage>
      <Card>
        <CardContent className="pt-6">
          <LoginForm next={next} initialStep={actor ? 'setPassword' : 'phone'} dev={devCodes()} />
        </CardContent>
      </Card>
    </CenteredPage>
  )
}
