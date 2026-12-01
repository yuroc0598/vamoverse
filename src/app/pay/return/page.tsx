import { redirect } from 'next/navigation'
import { CenteredPage } from '@/components/brand'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { RETURN_COPY } from '@/lib/format'
import { currentActor } from '@/server/auth/session'
import { appLinkFor, safeReturnPath } from '@/server/return-url'
import { OpenApp } from './open-app'

export const metadata = { title: 'Vamoverse' }

export default async function PaymentReturnPage({ searchParams }: { searchParams: Promise<{ to?: string; status?: string }> }) {
  const { to, status } = await searchParams
  const path = safeReturnPath(to)
  if (await currentActor()) {
    if (status !== 'cancelled') redirect(path)
    const url = new URL(path, 'https://app.invalid')
    url.searchParams.set('checkout', 'cancelled')
    redirect(`${url.pathname}${url.search}${url.hash}`)
  }
  const copy = status === 'paid' ? RETURN_COPY.paid : status === 'card_saved' ? RETURN_COPY.card_saved : status === 'cancelled' ? RETURN_COPY.cancelled : RETURN_COPY.done
  const appLink = appLinkFor(path)
  return (
    <CenteredPage>
      <Card>
        <CardHeader>
          <CardTitle>{copy}</CardTitle>
          <CardDescription>{RETURN_COPY.backToApp}</CardDescription>
        </CardHeader>
        <CardContent>
          <OpenApp href={appLink} label={RETURN_COPY.openApp} />
        </CardContent>
      </Card>
    </CenteredPage>
  )
}
