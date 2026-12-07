"use client"
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { EpButton } from '@/components/emerald/controls'
import { EP } from '@/components/emerald/styles'
import { call } from '@/lib/client/api'
import { GROUP_DETAILS_COPY as G } from '@/lib/format'
import { cn } from '@/lib/utils'

export function announceInput(threadId: string, body: string, chatBoundary: string | null) {
  return { threadId, body, chatBoundary }
}

export function AnnounceForm({ threadId, chatBoundary }: { threadId: string; chatBoundary: string | null }) {
  const router = useRouter()
  const [text, setText] = useState('')
  const [pending, setPending] = useState(false)

  async function submit() {
    const body = text.trim()
    if (!body) return void toast.error(G.announceBlank)
    if (pending) return
    setPending(true)
    try {
      await call('messages.announce', announceInput(threadId, body, chatBoundary))
      toast.success(G.announced)
      router.push(`/messages/${threadId}/info`)
      router.refresh()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
      setPending(false)
    }
  }

  return (
    <form noValidate onSubmit={(e) => { e.preventDefault(); void submit() }} className="space-y-3">
      <div>
        <label htmlFor="announcement" className={cn('mb-1.5 block text-sm font-medium', EP.text.title)}>{G.announceMessage}</label>
        <textarea id="announcement" rows={4} value={text} placeholder={G.announcePlaceholder} onChange={(e) => setText(e.target.value)} maxLength={4000}
          className={cn(EP.inputAuth, 'py-3 text-base sm:text-sm')} />
      </div>
      <p className={cn('text-sm', EP.text.secondary)}>{G.announceHelper}</p>
      <EpButton surface="sheet" variant="primary" type="submit" className="w-full" aria-disabled={pending || undefined} data-log="chat.announce">{G.announce}</EpButton>
    </form>
  )
}
