"use client"
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'

export function SimulateButtons({ action, id, cancelUrl }: { action: string; id: string; cancelUrl: string | null }) {
  const [pending, setPending] = useState(false)
  return (
    <div className="flex gap-3">
      <Button disabled={pending} onClick={async () => {
        setPending(true)
        const response = await fetch('/api/dev/simulate', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, id }),
        })
        const payload = await response.json()
        if (!response.ok) {
          setPending(false)
          return toast.error(payload.error?.message ?? 'Simulation failed')
        }
        window.location.assign(payload.data.redirect)
      }}>{pending ? 'Working…' : 'Complete'}</Button>
      <Button variant="outline" onClick={() => { if (cancelUrl) window.location.assign(cancelUrl); else window.history.back() }}>Go back</Button>
    </div>
  )
}
