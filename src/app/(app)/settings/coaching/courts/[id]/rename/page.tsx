import { notFound } from 'next/navigation'
import { BackLink } from '@/components/back-to-me'
import { requireProviderPage } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'
import { RenameCourtForm } from './rename-form'

export default async function RenameCourtPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireProviderPage()
  const { id } = await params
  const courts = await runAs(actor)('courts.list', {})
  const court = courts.find((c) => c.id === id)
  if (!court) notFound()
  return (
    <div className="mx-auto max-w-md space-y-3 md:space-y-5">
      <BackLink href="/settings/coaching/courts" label="Home courts" />
      <h1 className="px-1 text-2xl font-bold">Rename court</h1>
      <div className="rounded-2xl border bg-white p-5">
        <RenameCourtForm court={court} />
      </div>
    </div>
  )
}
