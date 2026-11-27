import { redirect } from 'next/navigation'
import { CenteredPage } from '@/components/brand'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { PHONE_VERIFY_COPY } from '@/lib/format'
import { safeNext } from '@/lib/navigation'
import { requireSession } from '@/server/auth/guards'
import { authMode } from '@/server/config'
import { VerifyPhoneForm } from './verify-phone-form'

export const metadata = { title: 'Verify your mobile · Vamoverse' }

export default async function VerifyPhonePage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const actor = await requireSession()
  const next = safeNext((await searchParams).next)
  if (actor.phoneVerified && !actor.askTexts) redirect(next)
  const step = actor.phoneVerified ? 'texts' : 'phone'
  return (
    <CenteredPage>
      <Card>
        <CardHeader>
          <CardTitle>{step === 'phone' ? PHONE_VERIFY_COPY.title : PHONE_VERIFY_COPY.textsTitle}</CardTitle>
          <CardDescription>{step === 'phone' ? PHONE_VERIFY_COPY.why : PHONE_VERIFY_COPY.textsWhy}</CardDescription>
        </CardHeader>
        <CardContent>
          <VerifyPhoneForm step={step} next={next} askTexts={actor.askTexts} />
          {authMode() === 'dev' && step === 'phone' && <p className="mt-4 text-xs text-muted-foreground">{PHONE_VERIFY_COPY.devHint}</p>}
        </CardContent>
      </Card>
    </CenteredPage>
  )
}
