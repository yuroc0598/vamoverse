"use client"
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { sendRequest } from '@/lib/client/actions'
import { ask } from '@/lib/client/ask'
import type { RefundMarkSent } from '@/api/types.gen'
import { refundToldText } from '@/lib/camp-refunds'

export function RefundMarkSentButton({ mark, parentName }: { mark: RefundMarkSent; parentName: string }) {
  const router = useRouter()
  const [pending, setPending] = useState(false)
  return (
    <Button size="sm" variant="outline" disabled={pending} onClick={async () => {
      if (!await ask(mark.body, mark.button, mark.title)) return
      setPending(true)
      try {
        await sendRequest(mark.request)
        toast.success(refundToldText(parentName))
        router.refresh()
      } catch (failure) {
        toast.error(failure instanceof Error ? failure.message : 'Something went wrong.')
      } finally {
        setPending(false)
      }
    }}>{mark.button}</Button>
  )
}
