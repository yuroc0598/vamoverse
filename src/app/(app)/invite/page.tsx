import { CopyButton } from '@/components/copy-button'
import { ListSection } from '@/components/me-list'
import { ShareButton } from '@/components/share-button'
import { INVITE_PAGE_COPY as C, ME_TABS_COPY } from '@/lib/format'
import { BackLink } from '@/components/back-to-me'
import { requireProviderPage } from '@/web/guards'
import { ask } from '@/web/ask'
import { getInvitePage } from '@/api/sdk.gen'
import { qrSvg } from '@/web/qr'
import { InviteByPhone } from './invite-by-phone'
import { NotJoinedRow } from './not-joined-row'
import { formatDateTime, todayIn } from '@/lib/time'
import { viewerTimeZone } from '@/lib/viewer-time-zone'

export default async function InvitePage() {
  const actor = await requireProviderPage()
  const [page, timeZone] = await Promise.all([ask(getInvitePage), viewerTimeZone()])
  const qr = await qrSvg(page.inviteUrl)
  const today = todayIn(timeZone)
  const dayOf = (at: Date) => new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date(at))
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <BackLink href="/messages" label={ME_TABS_COPY.chat} />
      <h1 className="px-1 text-2xl font-bold">{C.title}</h1>
      <div className="space-y-3 rounded-2xl border bg-white p-4">
        <p className="break-all text-sm font-medium">{page.inviteUrl.replace(/^https?:\/\//, '')}</p>
        <div className="grid grid-cols-2 gap-3">
          <ShareButton title={actor.displayName} url={page.inviteUrl} label={C.share} className="w-full" />
          <CopyButton text={page.inviteUrl} />
        </div>
        {qr && <div role="img" aria-label={C.qr} className="mx-auto w-48 rounded-xl border bg-white p-2 [&>svg]:h-auto [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: qr }} />}
      </div>
      <section aria-label={C.byPhone} className="rounded-2xl border bg-white p-4">
        <InviteByPhone />
      </section>
      {page.pending.length > 0 && (
        <ListSection title={C.notJoined.replace('{n}', String(page.pending.length))}>
          {page.pending.map((invite) => (
            <NotJoinedRow key={invite.id} id={invite.id} name={invite.name} phone={invite.phone} phoneText={invite.phoneText} email={invite.email} subject={invite.subject} message={invite.message}
              whenText={dayOf(invite.createdAt) === today ? C.invitedToday : C.invitedOn.replace('{date}', formatDateTime(invite.createdAt, timeZone, { hour: undefined, minute: undefined, weekday: undefined, year: undefined }))} />
          ))}
        </ListSection>
      )}
    </div>
  )
}
