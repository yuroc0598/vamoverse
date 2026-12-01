"use client"
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { choose } from '@/lib/client/choose'
import { call, callConfirmingOverlap, useCommand } from '@/lib/client/api'
import { useState } from 'react'
import { ask } from '@/lib/client/ask'

export function ArchiveOfferingButton({ offeringId }: { offeringId: string }) {
  const router = useRouter()
  const archive = useCommand('offerings.archive')
  return (
    <Button variant="outline" size="sm" disabled={archive.pending} onClick={async () => {
      const preview = await call('offerings.stopPreview', { offeringId }).catch((error: Error) => { toast.error(error.message); return null })
      if (!preview) return
      const picked = await choose(`${preview.title} ${preview.body}`, { cancel: preview.cancelLabel ?? undefined, keep: preview.keepLabel ?? undefined, back: preview.backLabel }, ['cancel', 'keep', 'back'])
      if (picked !== 'cancel' && picked !== 'keep') return
      const result = await archive.run({ offeringId, cancelBooked: picked === 'cancel' })
      if (!result) return
      toast.success(result.message)
      router.push('/lessons')
    }}>Stop series</Button>
  )
}

export function RemoveEmptyDatesButton({ offeringId, label, confirm }: { offeringId: string; label: string; confirm: string }) {
  const router = useRouter()
  const remove = useCommand('offerings.removeEmptyDates')
  return (
    <Button variant="outline" size="sm" disabled={remove.pending} onClick={async () => {
      if (!await ask(confirm)) return
      const result = await remove.run({ offeringId })
      if (!result) return
      toast.success(result.message)
      router.refresh()
    }}>{label}</Button>
  )
}

export function AddDateBackButton({ offeringId, date, label }: { offeringId: string; date: string; label: string }) {
  const router = useRouter()
  const [pending, setPending] = useState(false)
  return (
    <Button variant="outline" size="sm" disabled={pending} onClick={async () => {
      setPending(true)
      const result = await callConfirmingOverlap('offerings.addDate', { offeringId, date }).finally(() => setPending(false))
      if (!result) return
      toast.success(result.message)
      router.refresh()
    }}>{label}</Button>
  )
}
