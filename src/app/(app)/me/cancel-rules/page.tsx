import { EmeraldPage, EpBarBack } from '@/components/emerald/page'
import { CANCEL_RULES_COPY as C, ME_COPY } from '@/lib/format'
import { hubBack } from '@/lib/hub-return'
import { requireProviderPage } from '@/web/guards'
import { ask } from '@/web/ask'
import { getCoachSettings } from '@/api/sdk.gen'
import { CancelRulesForm } from './cancel-rules-form'

export default async function CancelRulesPage({ searchParams }: { searchParams: Promise<{ from?: string | string[] }> }) {
  await requireProviderPage()
  const { from } = await searchParams
  const hub = from ? hubBack(from) : null
  const back = hub && hub.href !== '/me' ? hub : { href: '/settings', label: ME_COPY.settings }
  const s = await ask(getCoachSettings)
  const session = s.offersCoaching === false
  return (
    <EmeraldPage title={ME_COPY.cancelRules} tone="bar" back={<EpBarBack href={back.href} label={back.label} />}>
      <div className="mx-auto max-w-md space-y-5">
        <p className="px-1 text-[13px] text-emerald-pearl-readable">{C.intro}</p>
        <CancelRulesForm
          rules={{ cancelWindowHours: s.cancelWindowHours, lateCancelFeePct: s.lateCancelFeePct, noShowFeePct: s.noShowFeePct }}
          noun={session ? 'session' : 'lesson'}
        />
        <p className="px-1 text-[13px] text-emerald-pearl-readable">{session ? C.bookedSession : C.bookedLesson}</p>
      </div>
    </EmeraldPage>
  )
}
