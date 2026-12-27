import { EpBack } from '@/components/emerald/controls'
import { EmeraldPage } from '@/components/emerald/page'
import { CHAT_LIST_COPY, PERSON_REPORT_COPY } from '@/lib/format'
import { orNotFound, requireOnboarded } from '@/web/guards'
import { ask } from '@/web/ask'
import { chatBoundaryOf } from '@/web/boundaries'
import { resolveAuth } from '@/web/session'
import { listMessages } from '@/api/sdk.gen'
import { ReportReasons } from './report-reasons'

export default async function ReportPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ select?: string }> }) {
  await requireOnboarded()
  const auth = await resolveAuth()
  const chatBoundary = auth?.kind === 'web' ? chatBoundaryOf(auth.authSessionKey) : null
  const [{ id }, { select }] = await Promise.all([params, searchParams])
  await orNotFound(ask(listMessages, { path: { threadId: id }, query: { limit: 1 }, headers: { 'X-Page-Session': chatBoundary } }))
  return (
    <EmeraldPage title={PERSON_REPORT_COPY.title} size="default" titleSize="default" back={<EpBack href={`/messages/${id}/info`} label={CHAT_LIST_COPY.back} />}>
      <ReportReasons threadId={id} select={select ?? null} />
    </EmeraldPage>
  )
}
