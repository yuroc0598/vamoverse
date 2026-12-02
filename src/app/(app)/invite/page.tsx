import { CopyButton } from '@/components/copy-button'
import { ListSection } from '@/components/me-list'
import { ShareButton } from '@/components/share-button'
import { INVITE_PAGE_COPY as C } from '@/lib/format'
import { requireProviderPage } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'
import { qrSvg } from '@/server/qr-svg'
import { ImportContacts, InviteRow } from '../crew/crew-forms'

export default async function InvitePage() {
  const actor = await requireProviderPage()
  const page = await runAs(actor)('invites.page', {})
  const qr = await qrSvg(page.inviteUrl)
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <h1 className="px-1 text-2xl font-bold">{C.title}</h1>
      <div className="space-y-3 rounded-2xl border bg-white p-4">
        <p className="break-all text-sm font-medium">{page.inviteUrl.replace(/^https?:\/\//, '')}</p>
        <div className="grid grid-cols-2 gap-3">
          <ShareButton title={actor.displayName} url={page.inviteUrl} label={C.share} className="h-10 w-full" />
          <CopyButton text={page.inviteUrl} />
        </div>
        {qr && <div role="img" aria-label={C.qr} className="mx-auto w-48 rounded-xl border bg-white p-2 [&>svg]:h-auto [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: qr }} />}
      </div>
      <section aria-label={C.byPhone} className="rounded-2xl border bg-white p-4">
        <ImportContacts label={C.byPhone} hint={C.byPhoneHint} />
      </section>
      {page.pending.length > 0 && (
        <ListSection title={C.notJoined.replace('{n}', String(page.pending.length))}>
          {page.pending.map((invite) => <InviteRow key={invite.id} invite={invite} />)}
        </ListSection>
      )}
    </div>
  )
}
