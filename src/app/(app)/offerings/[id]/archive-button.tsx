"use client"
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { choose } from '@/lib/client/choose'
import { send, sendWithQuestions, useAction } from '@/lib/client/actions'
import { addOfferingDate, previewStopOffering, removeEmptyDates, stopOffering } from '@/api/sdk.gen'
import { useState } from 'react'
import { ask } from '@/lib/client/ask'

export function ArchiveOfferingButton({ offeringId }: { offeringId: string }) {
  const router = useRouter()
  const archive = useAction(stopOffering)
  return (
    <Button variant="outline" size="sm" disabled={archive.pending} onClick={async () => {
      const preview = await send(previewStopOffering, { path: { offeringId } }).catch((error: Error) => { toast.error(error.message); return null })
      if (!preview) return
      const picked = await choose(`${preview.title} ${preview.body}`, { cancel: preview.cancelLabel ?? undefined, keep: preview.keepLabel ?? undefined, back: preview.backLabel }, ['cancel', 'keep', 'back'])
      if (picked !== 'cancel' && picked !== 'keep') return
      const result = await archive.run({ path: { offeringId }, body: { cancelBooked: picked === 'cancel' } })
      if (!result) return
      toast.success(result.message)
      router.push('/lessons')
    }}>Stop series</Button>
  )
}

export function RemoveEmptyDatesButton({ offeringId, label, confirm }: { offeringId: string; label: string; confirm: string }) {
  const router = useRouter()
  const remove = useAction(removeEmptyDates)
  return (
    <Button variant="outline" size="sm" disabled={remove.pending} onClick={async () => {
      if (!await ask(confirm)) return
      const result = await remove.run({ path: { offeringId } })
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
      const result = await sendWithQuestions(addOfferingDate, { path: { offeringId }, body: { date } }).finally(() => setPending(false))
      if (!result) return
      toast.success(result.message)
      router.refresh()
    }}>{label}</Button>
  )
}
