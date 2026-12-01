"use client"
import { useState } from 'react'
import { toast } from 'sonner'
import { Button, buttonVariants } from '@/components/ui/button'
import { call } from '@/lib/client/api'
import { CALENDAR_COPY } from '@/lib/format'
import { ask } from '@/lib/client/ask'

export function CalendarLinks({ feed: initial }: { feed: { httpsUrl: string; webcalUrl: string; googleUrl: string } }) {
  const [feed, setFeed] = useState(initial)
  return (
    <div className="space-y-4 text-sm">
      <div className="flex flex-wrap gap-2">
        <a href={feed.webcalUrl} className={buttonVariants()}>{CALENDAR_COPY.apple}</a>
        <a href={feed.googleUrl} target="_blank" rel="noreferrer" className={buttonVariants({ variant: 'outline' })}>{CALENDAR_COPY.google}</a>
        <Button variant="outline" onClick={async () => { await navigator.clipboard.writeText(feed.httpsUrl); toast.success(CALENDAR_COPY.copied) }}>{CALENDAR_COPY.copy}</Button>
      </div>
      <p className="text-muted-foreground">{CALENDAR_COPY.googleDelay}</p>
      <p className="text-muted-foreground">{CALENDAR_COPY.private}</p>
      <Button variant="ghost" onClick={async () => {
        if (!await ask(CALENDAR_COPY.resetConfirm)) return
        try { setFeed(await call('calendar.resetFeed', {})); toast.success('New link ready') } catch (e) { toast.error(e instanceof Error ? e.message : 'Could not reset.') }
      }}>{CALENDAR_COPY.reset}</Button>
    </div>
  )
}
