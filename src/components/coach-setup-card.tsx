"use client"
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Check, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ShareButton } from '@/components/share-button'
import { useAction } from '@/lib/client/actions'
import { dismissCoachSetup } from '@/api/sdk.gen'
import type { CoachSetup } from '@/api/types.gen'

export function CoachSetupCard({ setup }: { setup: CoachSetup }) {
  const router = useRouter()
  const dismiss = useAction(dismissCoachSetup)
  return (
    <section className="space-y-3 rounded-2xl border bg-white p-5">
      <div className="flex items-start justify-between gap-3">
        <h2 className="font-semibold">{setup.title}</h2>
        <button type="button" aria-label="Close" className="-m-3 flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-gray-100" disabled={dismiss.pending}
          onClick={async () => { if (await dismiss.run({})) router.refresh() }}><X className="h-4 w-4" /></button>
      </div>
      <ol className="space-y-3">
        {setup.items.map((item) => (
          <li key={item.key} className="flex items-start gap-3 text-sm">
            <span className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${item.done ? 'border-green-600 bg-green-600 text-white' : ''}`}>
              {item.done && <Check className="h-3 w-3" />}
            </span>
            <div className="min-w-0 flex-1 space-y-2">
              <p className="font-medium">{item.title}</p>
              <p className="text-muted-foreground">{item.text}</p>
              {item.key === 'share' ? (
                <ShareButton title={setup.share.text} url={setup.share.url} />
              ) : item.options ? (
                <div className="flex flex-wrap gap-2">
                  {item.options.map((o) => <Button key={o.label} asChild size="sm" variant="outline"><Link href={o.href}>{o.label}</Link></Button>)}
                </div>
              ) : !item.done && (
                <Button asChild size="sm" variant="outline"><Link href={item.href}>{item.actionLabel}</Link></Button>
              )}
            </div>
          </li>
        ))}
      </ol>
    </section>
  )
}
