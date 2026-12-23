import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { EpBack } from '@/components/emerald/controls'
import { EmeraldPage } from '@/components/emerald/page'
import { GROUP_REPORT_COPY, THREAD_COPY } from '@/lib/format'
import { orNotFound, requireOnboarded } from '@/web/guards'
import { ask } from '@/web/ask'
import { listThreadMembers } from '@/api/sdk.gen'
import { ReportReasons } from './report-reasons'

export default async function GroupReportPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireOnboarded()
  const { id } = await params
  const info = await orNotFound(ask(listThreadMembers, { path: { threadId: id } }))
  const settingsHref = `/messages/${id}/settings`
  const verifiedBy = (await headers()).get('x-request-id') ?? ''
  if (!info.canReportGroup) redirect(settingsHref)
  return (
    <EmeraldPage title={GROUP_REPORT_COPY.title} size="default" titleSize="default" back={<EpBack href={settingsHref} label={THREAD_COPY.settings} />}>
      <ReportReasons key={`${actor.userId}:${id}`} viewer={actor.userId} threadId={id} settingsHref={settingsHref} verifiedBy={verifiedBy} />
    </EmeraldPage>
  )
}
