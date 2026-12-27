import { LegalReturn } from '@/components/legal-return'
import { LegalDoc } from '@/components/legal-doc'
import { LEGAL_TERMS } from '@/lib/legal-text'

export const metadata = { title: 'Terms · Vamoverse' }

export default async function TermsPage({ searchParams }: { searchParams: Promise<{ from?: string | string[] }> }) {
  const { from } = await searchParams
  return (
    <div className="space-y-3">
      <LegalReturn from={from} />
      <LegalDoc title={LEGAL_TERMS.title} blocks={LEGAL_TERMS.blocks} />
    </div>
  )
}
