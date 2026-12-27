import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ChevronLeft } from 'lucide-react'
import { ME_TABS_COPY, INVITE_PAGE_COPY as I, ratingValueText } from '@/lib/format'
import { SHARE_PAGE_COPY as C } from '@/lib/client/share-link'
import { requireOnboarded } from '@/web/guards'
import { ask } from '@/web/ask'
import { getAccount, getCoachSettings, getMePage, getProfileVisibility, listPlayers, listShareTexts } from '@/api/sdk.gen'
import { qrSvg } from '@/web/qr'
import { ShareCard } from './share-card'
import { ShareActions } from './share-buttons'
import { SharePendingRow } from './share-pending'

function inviteWhen(sentAt: Date | null, status: string): string | null {
  if (status !== 'sent') return I.notSentYet
  if (!sentAt) return I.invitedToday
  const day = new Date(sentAt)
  const today = new Date()
  const sameDay = day.getFullYear() === today.getFullYear() && day.getMonth() === today.getMonth() && day.getDate() === today.getDate()
  if (sameDay) return I.invitedToday
  return I.invitedOn.replace('{date}', new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' }).format(day))
}

export default async function SharePage() {
  const actor = await requireOnboarded()
  const { groups } = await ask(getMePage)
  const share = groups.find((g) => g.key === 'you')?.rows.find((r) => r.key === 'share')?.share
  if (!share) notFound()
  const [account, listed, visibility, pending] = await Promise.all([ask(getAccount, {}), ask(listPlayers, {}), ask(getProfileVisibility, {}), ask(listShareTexts, {}).then((answer) => answer.invites).catch((): [] => [])])
  const vs: Record<string, boolean> = {}
  for (const s of visibility.switches) vs[s.key] = s.visible
  const me = listed.items.find((p) => p.id === actor.playerId)
  const kids = listed.items.filter((p) => p.id !== actor.playerId)
  const rating = me?.utrSingles != null ? `UTR ${me.utrSingles}` : me?.ntrp != null ? `NTRP ${ratingValueText('ntrp', me.ntrp)}` : me?.wtn != null ? `WTN ${me.wtn}` : null
  const settings = actor.providerId ? await ask(getCoachSettings) : null
  const role = settings ? (settings.offersCoaching ? 'Coach' : 'Paid hitter') : rating || kids.length === 0 ? 'Player' : null
  const line = [role, vs.rating === false ? null : rating, vs.city === false ? null : account.city].filter((v): v is string => Boolean(v)).join(' · ') || null
  const qr = await qrSvg(share.url)
  const card = { name: account.displayName || actor.displayName, username: account.username, line, photoUrl: account.photoUrl, qr }
  return (
    <div className="min-h-[100dvh] bg-[linear-gradient(180deg,#DFE9E2,#F5F6F6_65%)] md:min-h-screen">
      <header className="mx-auto flex h-[52px] w-full max-w-2xl items-center gap-2 px-2">
        <Link href="/me" aria-label={ME_TABS_COPY.me} data-log="me.subBack" className="flex h-11 w-11 shrink-0 items-center justify-center text-[#1D2124]">
          <ChevronLeft className="h-6 w-6" aria-hidden />
        </Link>
        <h1 className="min-w-0 flex-1 truncate text-center text-[17px] font-semibold text-[#1D2124]">{C.title}</h1>
        <span className="w-11 shrink-0" aria-hidden />
      </header>
      <div className="mx-auto max-w-2xl space-y-4 px-4 pb-8 pt-1">
        <ShareCard name={card.name} username={card.username} line={card.line} photoUrl={card.photoUrl} qr={card.qr} />
        <ShareActions url={share.url} card={card} />
        {pending.length > 0 && (
          <section className="mx-auto w-full max-w-[392px]">
            <h2 className="mb-2 px-1 text-[17px] font-[650] text-[#1D2124]">{C.notJoinedYet}</h2>
            <ul className="overflow-hidden rounded-2xl bg-white py-2">
              {pending.map((invite, i) => {
                const email = (invite as unknown as { email?: string | null }).email ?? null
                const phone = (invite.phoneText ?? invite.phone ?? null) as string | null
                return (
                  <li key={invite.id}>
                    {i > 0 && <div className="ml-4 border-t border-[#ECEEEE]" aria-hidden />}
                    <SharePendingRow inviteId={invite.id} name={invite.name} address={phone ?? email ?? ''} when={inviteWhen(invite.sentAt, invite.status)} sent={invite.status === 'sent'} canSend={phone !== null} />
                  </li>
                )
              })}
            </ul>
          </section>
        )}
      </div>
    </div>
  )
}
