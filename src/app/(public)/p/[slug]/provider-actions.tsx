"use client"
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { toast } from 'sonner'
import { useAction } from '@/lib/client/actions'
import { buyPackage, joinCoach } from '@/api/sdk.gen'
import { FEE_COPY, formatMoney, MY_COACHES_COPY } from '@/lib/format'
import type { PublicPackage as Package } from '@/api/types.gen'

export function JoinCrewButton({ coachName, slug, inviteCode, signedIn, joined, isSelf }: { coachName: string; slug: string; inviteCode: string | null; signedIn: boolean; joined: boolean; isSelf: boolean }) {
  const router = useRouter()
  const first = coachName.trim().split(/\s+/)[0] || coachName
  const join = useAction(joinCoach, { success: MY_COACHES_COPY.joined.replace('{coach}', first) })
  if (isSelf || joined || !inviteCode) return null
  return (
    <Button variant="outline" size="sm" className="h-11" disabled={join.pending} data-log="coachPage.join" onClick={async () => {
      if (!signedIn) return router.push(`/login?next=${encodeURIComponent(`/p/${slug}?invite=${inviteCode}`)}`)
      if (await join.run({ body: { code: inviteCode } })) router.refresh()
    }}>{MY_COACHES_COPY.join.replace('{coach}', first)}</Button>
  )
}

export function PackageList({ packages, signedIn, slug }: { packages: Package[]; signedIn: boolean; slug: string }) {
  const router = useRouter()
  const buy = useAction(buyPackage)
  return (
    <ul className="space-y-2">
      {packages.map((p) => p.durationMinutes === null || p.kinds.length !== 1 || p.kinds[0] !== 'private' ? null : (
        <li key={p.id} className="flex items-center justify-between gap-3 rounded-xl border bg-white p-4">
          <div>
            <div className="font-medium">{p.name}</div>
            <div className="text-xs text-muted-foreground">{p.credits} lessons · {p.durationMinutes} min each{p.validDays ? ` · use within ${p.validDays} days` : ''}</div>
            <div className="text-xs text-muted-foreground">{formatMoney(p.priceCents)} {FEE_COPY.feeLine.replace('{fee}', formatMoney(p.processingFeeCents))}</div>
          </div>
          <Button size="sm" className="h-11" disabled={buy.pending} onClick={async () => {
            if (!signedIn) return router.push(`/login?next=/p/${slug}`)
            const result = await buy.run({ path: { packageId: p.id }, body: {} })
            if (!result) return
            if (result.checkoutUrl) window.location.assign(result.checkoutUrl)
            else if (result.message) toast.success(result.message)
          }}>Buy {formatMoney(p.totalCents)}</Button>
        </li>
      ))}
    </ul>
  )
}
