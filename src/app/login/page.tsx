import { redirect } from 'next/navigation'
import { CenteredPage } from '@/components/brand'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { AUTH_COPY } from '@/lib/format'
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
        <CardHeader>
          <CardTitle>{AUTH_COPY.title}</CardTitle>
          <CardDescription>{AUTH_COPY.subtitle}</CardDescription>
        </CardHeader>
        <CardContent>
          <LoginForm next={next} initialStep={actor ? 'setPassword' : 'phone'} dev={devCodes()} />
        </CardContent>
      </Card>
    </CenteredPage>
  )
}
