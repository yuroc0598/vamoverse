"use client"
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { CalendarDays } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { EP } from '@/components/emerald/styles'
import { resetCalendarFeed } from '@/api/sdk.gen'
import type { CalendarFeed } from '@/api/types.gen'
import { useAction } from '@/lib/client/actions'
import { ApiError } from '@/lib/api'
import { CALENDAR_COPY } from '@/lib/format'
import { ask } from '@/lib/client/ask'
import {
  connectedLabel,
  removeSyncConnection,
  signInAgain,
  SYNC_COPY,
  type ProviderConnection,
  type SyncProvider,
  type SyncSource,
} from '@/lib/calendar-sync'
import { serverSyncSource } from '@/components/calendar-sync/source'

const PROVIDERS: { id: SyncProvider; title: string }[] = [
  { id: 'google', title: CALENDAR_COPY.googleHeading },
  { id: 'outlook', title: CALENDAR_COPY.outlookHeading },
]

function subtitleOf(found: ProviderConnection | undefined): string {
  if (!found || !found.available || found.state === 'not_connected') return CALENDAR_COPY.notConnected
  if (found.state === 'choose_calendar') return CALENDAR_COPY.notConnected
  if (found.state === 'connected') return connectedLabel(found.calendarName ?? '')
  if (found.state === 'needs_permission') return signInAgain(found.calendarName ?? '')
  return CALENDAR_COPY.notConnected
}

async function copyLink(url: string) {
  await navigator.clipboard.writeText(url)
  toast.success(CALENDAR_COPY.copied)
}

export function CalendarSync({ feed: initialFeed, source = serverSyncSource }: { feed: CalendarFeed; source?: SyncSource }) {
  const router = useRouter()
  const [feed, setFeed] = useState(initialFeed)
  const [rows, setRows] = useState<ProviderConnection[] | null>(null)
  const [appleOpen, setAppleOpen] = useState(false)
  const [leaving, setLeaving] = useState<SyncProvider | null>(null)
  const [disconnecting, setDisconnecting] = useState<SyncProvider | null>(null)
  const disconnect = useAction(removeSyncConnection, { success: CALENDAR_COPY.disconnected })
  const reset = useAction(resetCalendarFeed, { success: CALENDAR_COPY.newLinkReady })

  useEffect(() => {
    let on = true
    const load = async () => {
      const answer = await source.connections().catch(() => null)
      if (on && answer) setRows(answer.providers)
    }
    void load()
    window.addEventListener('focus', load)
    return () => {
      on = false
      window.removeEventListener('focus', load)
    }
  }, [source])

  const reload = async () => {
    try {
      setRows((await source.connections()).providers)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
    }
  }

  const openChoice = (provider: SyncProvider) => router.push(`/settings/calendar/${provider}`)

  const startOAuth = async (provider: SyncProvider) => {
    setLeaving(provider)
    try {
      const answer = await source.authorize(provider)
      window.location.assign(answer.authorizeUrl)
    } catch (error) {
      setLeaving(null)
      if (error instanceof ApiError && error.reason === 'calendar_not_configured') {
        openChoice(provider)
        return
      }
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
    }
  }

  const found = (provider: SyncProvider) => rows?.find((row) => row.provider === provider)

  const onConnect = (provider: SyncProvider) => {
    const row = found(provider)
    if (!row || !row.available || row.state === 'choose_calendar' || row.state === 'calendar_gone') {
      openChoice(provider)
      return
    }
    void startOAuth(provider)
  }

  if (appleOpen) {
    return (
      <div className="space-y-4 text-sm">
        <Button variant="ghost" onClick={() => setAppleOpen(false)}>{CALENDAR_COPY.back}</Button>
        <h2 className="text-lg font-bold">{CALENDAR_COPY.appleHeading}</h2>
        <p>{CALENDAR_COPY.addedTo.replace('{name}', CALENDAR_COPY.appleHeading)}</p>
        <p className="text-muted-foreground">{CALENDAR_COPY.appleNote}</p>
        <div className="flex flex-wrap gap-2">
          <Button asChild><a href={feed.webcalUrl}>{CALENDAR_COPY.appleAction}</a></Button>
          <Button variant="outline" onClick={() => setAppleOpen(false)}>{CALENDAR_COPY.done}</Button>
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <ul className="divide-y rounded-xl border bg-white">
        <li className="flex items-center gap-3 p-4">
          <CalendarDays className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="text-[17px] font-medium">{CALENDAR_COPY.appleHeading}</p>
            <p className="truncate text-[13px] text-muted-foreground">{CALENDAR_COPY.notConnected}</p>
          </div>
          <button type="button" onClick={() => setAppleOpen(true)} className="shrink-0 text-[15px] font-semibold text-[#4F7463]">{CALENDAR_COPY.connect}</button>
        </li>
        {PROVIDERS.map((meta) => {
          const row = found(meta.id)
          const red = row?.state === 'needs_permission'
          return (
            <li key={meta.id} className="flex items-center gap-3 p-4">
              <CalendarDays className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="text-[17px] font-medium">{meta.title}</p>
                <p className={red ? 'text-[13px] text-[#A7202D]' : 'truncate text-[13px] text-muted-foreground'}>{subtitleOf(row)}</p>
              </div>
              {row?.available === true && row.state === 'connected' ? (
                <span className="flex shrink-0 items-center gap-4">
                  <button type="button" disabled={rows === null} onClick={() => openChoice(meta.id)} className="shrink-0 text-[15px] font-semibold text-[#4F7463]">{SYNC_COPY.switch}</button>
                  <button type="button" disabled={disconnect.pending} onClick={() => setDisconnecting(meta.id)} className="shrink-0 text-[15px] font-semibold text-[#4F7463]">{CALENDAR_COPY.disconnect}</button>
                </span>
              ) : row?.available === true && row.state === 'needs_permission' ? (
                <span className="flex shrink-0 items-center gap-4">
                  <button
                    type="button"
                    disabled={leaving === meta.id || rows === null}
                    onClick={() => onConnect(meta.id)}
                    aria-label={`${CALENDAR_COPY.connect} ${meta.title}`}
                    className="shrink-0 text-[15px] font-semibold text-[#4F7463]"
                  >{CALENDAR_COPY.connect}</button>
                  <button type="button" disabled={disconnect.pending} onClick={() => setDisconnecting(meta.id)} className="shrink-0 text-[15px] font-semibold text-[#4F7463]">{CALENDAR_COPY.disconnect}</button>
                </span>
              ) : (
                <button
                  type="button"
                  disabled={leaving === meta.id || rows === null}
                  onClick={() => onConnect(meta.id)}
                  aria-label={`${CALENDAR_COPY.connect} ${meta.title}`}
                  className="shrink-0 text-[15px] font-semibold text-[#4F7463]"
                >{CALENDAR_COPY.connect}</button>
              )}
            </li>
          )
        })}
      </ul>
      <section className="space-y-1 px-1">
        <h2 className="text-[13px] font-semibold text-emerald-pearl-readable">{CALENDAR_COPY.privateTitle}</h2>
        <p className="text-[13px] text-emerald-pearl-readable">{CALENDAR_COPY.privateBlurb}</p>
        <div className="flex flex-col items-center gap-3 pt-2">
          <button type="button" onClick={() => copyLink(feed.httpsUrl)} className="text-[17px] font-semibold text-[#4F7463]">{CALENDAR_COPY.copyLink}</button>
          <button
            type="button"
            disabled={reset.pending}
            onClick={async () => {
              if (!await ask(CALENDAR_COPY.resetMessage, CALENDAR_COPY.resetLink, CALENDAR_COPY.resetTitle)) return
              const made = await reset.run({})
              if (made) setFeed(made)
            }}
            className="text-[17px] font-semibold text-[#4F7463]"
          >{CALENDAR_COPY.resetLink}</button>
        </div>
      </section>
      {disconnecting && (
        <div role="alertdialog" aria-modal="true" aria-label={CALENDAR_COPY.disconnectTitle} className={EP.confirm.scrim}>
          <div className={EP.confirm.surface}>
            <div className={EP.confirm.top}>
              <h2 className={EP.confirm.title}>{CALENDAR_COPY.disconnectTitle}</h2>
            </div>
            <p className={EP.confirm.body}>{CALENDAR_COPY.disconnectMessage}</p>
            <div className={EP.confirm.actions}>
              <button
                type="button"
                disabled={disconnect.pending}
                onClick={async () => {
                  const done = await disconnect.run({ path: { provider: disconnecting } })
                  setDisconnecting(null)
                  if (done) await reload()
                }}
                className="min-h-12 w-full text-[15px] font-semibold text-emerald-pearl-alert-red"
              >{CALENDAR_COPY.disconnect}</button>
              <button
                type="button"
                disabled={disconnect.pending}
                onClick={() => setDisconnecting(null)}
                className="min-h-12 w-full text-[15px] font-semibold text-[#4F7463]"
              >{CALENDAR_COPY.back}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
