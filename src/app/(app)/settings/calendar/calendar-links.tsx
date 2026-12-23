"use client"
import { useState } from 'react'
import { toast } from 'sonner'
import { Button, buttonVariants } from '@/components/ui/button'
import { resetCalendarFeed } from '@/api/sdk.gen'
import type { CalendarFeed } from '@/api/types.gen'
import { useAction } from '@/lib/client/actions'
import { CALENDAR_COPY } from '@/lib/format'
import { ask } from '@/lib/client/ask'

export function CalendarLinks({ feed: initial }: { feed: CalendarFeed }) {
  const [feed, setFeed] = useState(initial)
  const reset = useAction(resetCalendarFeed, { success: 'New link ready' })
  return (
    <div className="space-y-4 text-sm">
      <div className="flex flex-wrap gap-2">
        <a href={feed.webcalUrl} className={buttonVariants()}>{CALENDAR_COPY.apple}</a>
        <a href={feed.googleUrl} target="_blank" rel="noreferrer" className={buttonVariants({ variant: 'outline' })}>{CALENDAR_COPY.google}</a>
        <Button variant="outline" onClick={async () => { await navigator.clipboard.writeText(feed.httpsUrl); toast.success(CALENDAR_COPY.copied) }}>{CALENDAR_COPY.copy}</Button>
      </div>
      <p className="text-muted-foreground">{CALENDAR_COPY.googleDelay}</p>
      <p className="text-muted-foreground">{CALENDAR_COPY.private}</p>
      <Button variant="ghost" disabled={reset.pending} onClick={async () => {
        if (!await ask(CALENDAR_COPY.resetConfirm)) return
        const made = await reset.run({})
        if (made) setFeed(made)
      }}>{CALENDAR_COPY.reset}</Button>
    </div>
  )
}
