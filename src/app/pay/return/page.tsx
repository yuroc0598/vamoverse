import { redirect } from 'next/navigation'
import { CenteredPage } from '@/components/brand'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { RETURN_COPY } from '@/lib/format'
import { currentActor } from '@/web/session'
import { appLinkFor, safeReturnPath } from '@/web/links'
import { OpenApp } from './open-app'
import { returnStateOf, returnTarget } from './return-state'

export const metadata = { title: 'Vamoverse' }

export default async function PaymentReturnPage({ searchParams }: { searchParams: Promise<{ to?: string; status?: string }> }) {
  const { to, status } = await searchParams
  const path = safeReturnPath(to)
  const state = returnStateOf(status)
  if (await currentActor()) redirect(returnTarget(path, state))
  const title = status === 'card_saved' ? RETURN_COPY.card_saved : state === 'paid' ? RETURN_COPY.paid : state === 'cancelled' ? RETURN_COPY.cancelled : RETURN_COPY.checking
  const sub = state === 'checking' ? RETURN_COPY.checkingSub : RETURN_COPY.backToApp
  const appLink = appLinkFor(path)
  return (
    <CenteredPage>
      <Card>
        <CardHeader>
          <CardTitle>{title}</CardTitle>
          <CardDescription>{sub}</CardDescription>
        </CardHeader>
        <CardContent>
          <OpenApp href={appLink} label={RETURN_COPY.openApp} />
        </CardContent>
      </Card>
    </CenteredPage>
  )
}
