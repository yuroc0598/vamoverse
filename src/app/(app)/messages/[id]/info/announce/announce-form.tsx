"use client"
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { call } from '@/lib/client/api'
import { GROUP_DETAILS_COPY as G } from '@/lib/format'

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
        <label htmlFor="announcement" className="mb-1.5 block text-sm font-medium">{G.announceMessage}</label>
        <textarea id="announcement" rows={4} value={text} placeholder={G.announcePlaceholder} onChange={(e) => setText(e.target.value)} maxLength={4000}
          className="w-full rounded-xl border border-input bg-background px-4 py-3 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-clay-500 sm:text-sm" />
      </div>
      <p className="text-sm text-muted-foreground">{G.announceHelper}</p>
      <Button type="submit" className="w-full" aria-disabled={pending || undefined} data-log="chat.announce">{G.announce}</Button>
    </form>
  )
}
