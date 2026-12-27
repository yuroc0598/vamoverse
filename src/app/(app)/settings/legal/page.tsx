import Link from 'next/link'
import { ChevronRight, FileText, Lock } from 'lucide-react'
import { SETTINGS_PAGE_COPY as C } from '@/lib/format'
import { cn } from '@/lib/utils'
import { EmeraldPage } from '@/components/emerald/page'
import { EpBack } from '@/components/emerald/controls'
import { EP } from '@/components/emerald/styles'
import { legalDocumentHref } from '@/lib/legal-return'
import { requireOnboarded } from '@/web/guards'

const LEGAL_ROW = cn(EP.row, EP.settingsRow, 'w-full text-[15px] font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-emerald-pearl-emerald-green')

function LegalRow({ href, icon: Icon, title, dataLog }: { href: string; icon: React.ComponentType<{ className?: string }>; title: string; dataLog: string }) {
  return (
    <li>
      <Link href={href} data-log={dataLog} className={LEGAL_ROW}>
        <Icon className="h-5 w-5 shrink-0 text-emerald-pearl-emerald-green" aria-hidden />
        <span className={cn('min-w-0 flex-1', EP.text.title)}>{title}</span>
        <ChevronRight className={cn('h-4 w-4 shrink-0', EP.text.secondary)} aria-hidden />
      </Link>
    </li>
  )
}

export default async function LegalPage() {
  await requireOnboarded()
  return (
    <EmeraldPage title={C.termsPrivacy} size="default" titleSize="default" back={<EpBack href="/settings" label={C.title} data-log="me.subBack" />}>
      <ul>
        <LegalRow href={legalDocumentHref('/terms', 'legal')} icon={FileText} title={C.terms} dataLog="settings.terms" />
        <LegalRow href={legalDocumentHref('/privacy', 'legal')} icon={Lock} title={C.privacy} dataLog="settings.privacy" />
      </ul>
    </EmeraldPage>
  )
}
