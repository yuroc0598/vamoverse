"use client"
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { useCommand } from '@/lib/client/api'
import { FEE_COPY, formatMoney, MY_COACHES_COPY } from '@/lib/format'
import type { Package } from '@/server/modules/packages/packages'
import { ask } from '@/lib/client/ask'

export function JoinCrewButton({ coachName, slug, inviteCode, providerId, signedIn, joined, isSelf }: { coachName: string; slug: string; inviteCode: string | null; providerId: string; signedIn: boolean; joined: boolean; isSelf: boolean }) {
  const router = useRouter()
  const first = coachName.trim().split(/\s+/)[0] || coachName
  const join = useCommand('clients.join', { success: MY_COACHES_COPY.joined.replace('{coach}', first) })
  const leave = useCommand('clients.leave', { success: MY_COACHES_COPY.removed.replace('{coach}', coachName) })
  if (isSelf) return null
  if (joined) {
    return <Button variant="ghost" size="sm" className="text-red-700" disabled={leave.pending} onClick={async () => {
      if (await ask(MY_COACHES_COPY.confirm.replace('{coach}', coachName)) && await leave.run({ providerId })) router.refresh()
    }}>{MY_COACHES_COPY.remove.replace('{coach}', coachName)}</Button>
  }
  if (!inviteCode) return null
  return (
    <Button variant="outline" size="sm" disabled={join.pending} onClick={async () => {
      if (!signedIn) return router.push(`/login?next=${encodeURIComponent(`/p/${slug}?invite=${inviteCode}`)}`)
      if (await join.run({ code: inviteCode })) router.refresh()
    }}>{MY_COACHES_COPY.join.replace('{coach}', first)}</Button>
  )
}

export function PackageList({ packages, signedIn, slug }: { packages: Package[]; signedIn: boolean; slug: string }) {
  const router = useRouter()
  const buy = useCommand('packages.buy')
  return (
    <ul className="space-y-2">
      {packages.map((p) => (
        <li key={p.id} className="flex items-center justify-between gap-3 rounded-xl border bg-white p-4">
          <div>
            <div className="font-medium">{p.name}</div>
            <div className="text-xs text-muted-foreground">{p.credits} credits · {formatMoney(Math.round(p.priceCents / p.credits))} each{p.validDays ? ` · use within ${p.validDays} days` : ''}</div>
            <div className="text-xs text-muted-foreground">{formatMoney(p.priceCents)} {FEE_COPY.feeLine.replace('{fee}', formatMoney(p.processingFeeCents))}</div>
          </div>
          <Button size="sm" disabled={buy.pending} onClick={async () => {
            if (!signedIn) return router.push(`/login?next=/p/${slug}`)
            const result = await buy.run({ packageId: p.id })
            if (result) window.location.assign(result.checkoutUrl)
          }}>Buy {formatMoney(p.totalCents)}</Button>
        </li>
      ))}
    </ul>
  )
}
