import Link from 'next/link'
import { cn } from '@/lib/utils'
import { BackToMe } from '@/components/back-to-me'
import { buttonVariants } from '@/components/ui/button'
import { PUBLIC_EDIT_COPY } from '@/lib/format'
import { requireProviderPage } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'
import { ProviderView } from '../../../(public)/p/[slug]/provider-view'

export default async function MyPublicPage() {
  const actor = await requireProviderPage()
  const { slug } = await runAs(actor)('provider.settings', {})
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div className="flex items-center justify-between gap-3">
        <BackToMe />
        <Link href="/me/public-page" className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'flex h-11')} data-log="publicPage.edit">{PUBLIC_EDIT_COPY.edit}</Link>
      </div>
      <ProviderView slug={slug} invite={null} owner />
    </div>
  )
}
