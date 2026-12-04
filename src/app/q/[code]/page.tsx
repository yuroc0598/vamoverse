import { headers } from 'next/headers'
import { CenteredPage } from '@/components/brand'
import { Card } from '@/components/ui/card'
import { qrCodeAt } from '@/lib/adult-qr'
import { currentVisitor } from '@/server/auth/guards'
import { chatBoundaryOf } from '@/server/auth/chat-boundary'
import { resolveAuth } from '@/server/auth/session'
import { QrConnectPanel } from './qr-connect-panel'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Connect · Vamoverse', robots: { index: false, follow: false }, referrer: 'no-referrer' } as const

export default async function QrPage() {
  const path = (await headers()).get('x-pathname') ?? ''
  const valid = qrCodeAt(path) !== null
  const visitor = valid ? await currentVisitor() : null
  const auth = visitor && await resolveAuth()
  const boundary = auth && auth.kind === 'web' && auth.via === 'cookie' ? chatBoundaryOf(auth.authSessionKey) : null
  return (
    <CenteredPage>
      <Card className="p-6">
        <QrConnectPanel valid={valid} boundary={boundary} />
      </Card>
    </CenteredPage>
  )
}
