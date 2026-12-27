import { EpBack } from '@/components/emerald/controls'
import { EP } from '@/components/emerald/styles'
import { cn } from '@/lib/utils'
import { EmeraldPage } from '@/components/emerald/page'
import { CHAT_LIST_COPY, GROUP_REPORT_COPY, PERSON_REPORT_COPY } from '@/lib/format'
import { orNotFound, requireOnboarded } from '@/web/guards'
import { ask } from '@/web/ask'
import { chatBoundaryOf } from '@/web/boundaries'
import { resolveAuth } from '@/web/session'
import { listMessages } from '@/api/sdk.gen'
import { viewerTimeZone } from '@/lib/viewer-time-zone'
import { ReportMessages } from './report-messages'

const REASONS = ['spam', 'harassment', 'other'] as const

export default async function ReportMessagesPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ reason?: string; select?: string }> }) {
  await requireOnboarded()
  const auth = await resolveAuth()
  const chatBoundary = auth?.kind === 'web' ? chatBoundaryOf(auth.authSessionKey) : null
  const [{ id }, { reason, select }] = await Promise.all([params, searchParams])
  const { thread, messages } = await orNotFound(ask(listMessages, { path: { threadId: id }, query: { limit: 200 }, headers: { 'X-Page-Session': chatBoundary } }))
  const picked = (REASONS as readonly string[]).includes(reason ?? '') ? (reason as (typeof REASONS)[number]) : 'spam'
  const zone = await viewerTimeZone()
  const name = thread.peer?.label ?? thread.title
  const first = name.split(' ')[0] ?? name
  const items = messages.filter((m) => m.kind === 'text' && !m.deleted).map((m) => ({ id: m.id, body: m.body, senderName: m.senderName, createdAt: m.createdAt.toISOString(), mine: m.mine }))
  return (
    <EmeraldPage title={<><span className="block">{PERSON_REPORT_COPY.selectTitle}</span><span className={cn('block truncate text-[13px] font-normal leading-tight tracking-normal', EP.text.secondary)}>{name} · {GROUP_REPORT_COPY.reasons[picked]}</span></>} size="default" titleSize="default" back={<EpBack href={`/messages/${id}/report`} label={PERSON_REPORT_COPY.title} />}>
      <ReportMessages threadId={id} reason={picked} name={name} first={first} items={items} zone={zone} initial={select && items.some((m) => m.id === select) ? [select] : []} chatBoundary={chatBoundary} sentCopy={CHAT_LIST_COPY.reported} />
    </EmeraldPage>
  )
}
