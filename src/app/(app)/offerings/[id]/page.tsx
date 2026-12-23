import { OfferingForm } from '@/components/offering-form'
import { PageHeader, Section } from '@/components/page'
import { SessionRow } from '@/components/session-row'
import { todayIn } from '@/lib/time'
import { orNotFound, requireProviderPage } from '@/web/guards'
import { ask } from '@/web/ask'
import { getCoachSettings, getOffering, listCourts } from '@/api/sdk.gen'
import { AddDateBackButton, ArchiveOfferingButton, RemoveEmptyDatesButton } from './archive-button'
import { ME_COPY, OFFERING_NOUNS } from '@/lib/format'
import { BackLink } from '@/components/back-to-me'
import { lessonsBack } from '@/lib/lesson-filters'

export default async function OfferingPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ from?: string }> }) {
  await requireProviderPage()
  const [{ id }, { from }] = await Promise.all([params, searchParams])
  const back = lessonsBack(from)
  const offering = await orNotFound(ask(getOffering, { path: { offeringId: id } }))
  const [settings, courtList] = await Promise.all([ask(getCoachSettings), ask(listCourts)])
  const courts = courtList.items
  const upcoming = offering.upcoming
  const noun = OFFERING_NOUNS[offering.kind]
  const oneTime = !offering.repeatWeekdays && offering.slotsPerDay === 1
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      {offering.kind === 'hitting' ? <BackLink href="/hitting" label={ME_COPY.hitting} /> : <BackLink href={back.href} label={back.label} />}
      <PageHeader title={offering.title}
        description={oneTime ? undefined : offering.status === 'archived' ? 'This series is stopped.' : `Changes apply to future ${noun}s.`}
        actions={offering.status === 'active' && !oneTime ? <ArchiveOfferingButton offeringId={offering.id} /> : undefined} />
      {(offering.statusText || offering.inviteText) && (
        <div className="space-y-1 text-sm">
          {offering.statusText && <p className="font-medium">{offering.statusText}</p>}
          {offering.inviteText && <p className="text-muted-foreground">{offering.inviteText}</p>}
        </div>
      )}
      <Section title={oneTime ? 'When' : upcoming.length ? offering.upcomingTitle : 'Upcoming'}
        actions={offering.emptyDates ? <RemoveEmptyDatesButton offeringId={offering.id} label={offering.emptyDates.label} confirm={offering.emptyDates.confirm} /> : undefined}>
        <div className="space-y-2">
          {upcoming.length ? [
            ...upcoming.map((s) => ({ at: new Date(s.startsAt).getTime(), node: <SessionRow key={s.id} session={s} href={`/sessions/${s.id}`} showPrice={false}
              aside={s.whoText ? <span className="text-xs text-muted-foreground">{s.whoText}</span> : undefined} /> })),
            ...offering.gaps.map((g) => ({ at: new Date(g.startsAt).getTime(), node: (
              <div key={`gap-${g.date}`} className="flex items-center justify-between gap-3 rounded-xl border border-dashed px-4 py-3 text-sm text-muted-foreground">
                <span>{g.text}</span>
                {g.addBackLabel && <AddDateBackButton offeringId={offering.id} date={g.date} label={g.addBackLabel} />}
              </div>
            ) })),
          ].sort((a, b) => a.at - b.at).map((x) => x.node)
            : <p className="text-sm text-muted-foreground">{`No upcoming ${noun}s.`}</p>}
        </div>
      </Section>
      {offering.status === 'active' && (
        <Section title={oneTime ? `Edit this ${noun}` : 'Edit series'}>
          <OfferingForm settings={settings} courts={courts} offering={offering} today={todayIn(settings.timezone)} />
        </Section>
      )}
    </div>
  )
}
