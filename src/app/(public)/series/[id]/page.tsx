import type { Metadata } from 'next'
import Link from 'next/link'
import { ChevronLeft } from 'lucide-react'
import { SessionRow } from '@/components/session-row'
import { PageHeader, Section } from '@/components/page'
import { weeklyText } from '@/server/modules/messaging/subtitles'
import { formatDateTime } from '@/lib/time'
import { OFFERING_NOUNS } from '@/lib/format'
import { orNotFound, currentVisitor } from '@/server/auth/guards'
import { seriesDenied } from '@/lib/session-scope'
import { runAs } from '@/server/commands/run'
import type { SessionView } from '@/server/modules/schedule/sessions'

interface SeriesHeader {
  title: string
  providerName: string
  providerSlug: string
  kind: string
  description: string | null
  repeatWeekdays: number[] | null
  startTime: string
  timezone: string
}

interface SeriesSession extends SessionView {
  mine: string | null
}

// series.view lands with BE1's server bank; the call stays cast until the registry carries it.
async function load(id: string) {
  const actor = await currentVisitor()
  try {
    const view = await orNotFound(runAs(actor)('series.view' as 'sessions.view', { offeringId: id } as never) as unknown as Promise<{ series: SeriesHeader; sessions: SeriesSession[] }>)
    return { view, denied: null as string | null }
  } catch (error) {
    const denied = seriesDenied(error)
    if (denied) return { view: null, denied }
    throw error
  }
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { view } = await load((await params).id)
  if (!view) return { title: 'Series' }
  const title = `${view.series.title} · ${view.series.providerName}`
  return { title, description: title, openGraph: { title } }
}

const mineText = (mine: string | null) =>
  mine === 'booked' ? 'You’re booked' : mine === 'invited' ? 'You’re invited' : mine === 'waitlisted' ? 'Waitlisted' : mine === 'requested' ? 'Requested' : null

export default async function SeriesPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const { view, denied } = await load(id)
  if (!view) {
    return (
      <div className="mx-auto max-w-2xl space-y-6">
        <p className="rounded-xl border bg-white p-6 text-center text-sm">{denied}</p>
      </div>
    )
  }
  const { series, sessions } = view
  const noun = OFFERING_NOUNS[series.kind as keyof typeof OFFERING_NOUNS] ?? 'lesson'
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <Link href={`/p/${series.providerSlug}`} className="-ml-1 flex min-h-11 w-fit items-center gap-0.5 pr-3 text-sm font-medium text-court-500 hover:underline"><ChevronLeft className="h-4 w-4" aria-hidden />{series.providerName}</Link>
      <PageHeader title={series.title}
        description={series.repeatWeekdays?.length ? weeklyText(series.repeatWeekdays, series.startTime) : formatDateTime(sessions[0]?.startsAt ?? new Date(), series.timezone, { hour: undefined, minute: undefined })} />
      {series.description && <p className="text-sm text-muted-foreground">{series.description}</p>}
      <Section title={sessions.length ? `Upcoming ${sessions.length === 1 ? noun : `${noun}s`}` : 'Upcoming'}>
        <div className="space-y-2">
          {sessions.length ? sessions.map((s) => (
            <SessionRow key={s.id} session={s} href={`/s/${s.id}`} showPrice={false}
              aside={s.mine && mineText(s.mine) ? <span className="text-xs font-medium text-emerald-700">{mineText(s.mine)}</span> : undefined} />
          )) : <p className="text-sm text-muted-foreground">{`No upcoming ${noun}s.`}</p>}
        </div>
      </Section>
    </div>
  )
}
