import { LegalReturn } from '@/components/legal-return'
import { LegalDoc } from '@/components/legal-doc'
import { LEGAL_PRIVACY } from '@/lib/legal-text'

export const metadata = { title: 'Privacy · Vamoverse' }

export default async function PrivacyPage({ searchParams }: { searchParams: Promise<{ from?: string | string[] }> }) {
  const { from } = await searchParams
  return (
    <div className="space-y-3">
      <LegalReturn from={from} />
      <LegalDoc title={LEGAL_PRIVACY.title} blocks={LEGAL_PRIVACY.blocks} />
    </div>
  )
}
