import { notFound } from 'next/navigation'
import { SubHeader } from '@/components/hub-rows'
import { ME_TABS_COPY } from '@/lib/format'
import { SHARE_PAGE_COPY as C } from '@/lib/client/share-link'
import { requireOnboarded } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'
import { qrSvg } from '@/server/qr-svg'
import { SharePageView } from './share-page-view'

export default async function SharePage() {
  const actor = await requireOnboarded()
  if (!actor.providerId) notFound()
  const run = runAs(actor)
  const { groups } = await run('me.get', {})
  const share = groups.find((g) => g.key === 'you')?.rows.find((r) => r.key === 'share')?.share
  if (!share) notFound()
  const qr = await qrSvg(share.url)
  return (
    <div className="mx-auto max-w-2xl space-y-3">
      <div className="px-4"><SubHeader href="/me" back={ME_TABS_COPY.me} title={C.title} /></div>
      <div className="px-4"><SharePageView url={share.url} qr={qr} /></div>
    </div>
  )
}
