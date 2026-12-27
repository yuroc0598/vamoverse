import { notFound } from 'next/navigation'
import { EmeraldPage, EpBarBack } from '@/components/emerald/page'
import { ProviderDetail } from '@/components/calendar-sync/provider-detail'
import { CALENDAR_COPY } from '@/lib/format'
import { getSyncConnections, SYNC_COPY } from '@/lib/calendar-sync'
import { requireOnboarded } from '@/web/guards'
import { ask } from '@/web/ask'

const TITLES = {
  google: CALENDAR_COPY.googleHeading,
  outlook: CALENDAR_COPY.outlookHeading,
} as const

export default async function ProviderCalendarPage({
  params,
  searchParams,
}: {
  params: Promise<{ provider: string }>
  searchParams: Promise<{ grant?: string; problem?: string }>
}) {
  await requireOnboarded()
  const { provider } = await params
  if (provider !== 'google' && provider !== 'outlook') notFound()
  const query = await searchParams
  const rows = await ask(getSyncConnections).catch(() => null)
  const row = rows?.providers.find((found) => found.provider === provider) ?? null
  const sub = row?.available === false ? null : SYNC_COPY.chooseCalendar
  return (
    <EmeraldPage
      title={
        <span className="block">
          {TITLES[provider]}
          {sub && <span className="mt-0.5 block text-[12px] font-normal text-[#646B6F]">{sub}</span>}
        </span>
      }
      tone="bar"
      back={<EpBarBack href="/settings/calendar" label={CALENDAR_COPY.title} />}
    >
      <div className="mx-auto w-full max-w-[656px] space-y-5">
        <ProviderDetail
          provider={provider}
          title={TITLES[provider]}
          grant={query.grant ?? null}
          problem={query.problem ?? null}
          row={row}
        />
      </div>
    </EmeraldPage>
  )
}
