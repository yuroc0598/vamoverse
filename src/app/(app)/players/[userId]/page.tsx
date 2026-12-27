import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Avatar } from '@/components/avatar'
import { PhotoZoom } from '@/components/photo-zoom'
import { FollowButton } from '@/components/follow-button'
import { InviteWhoToSession } from '@/components/people/invite-who-sheet'
import { inviteTargets } from '@/web/links'
import { backTo, safeFrom, withFrom } from '@/lib/back'
import { FIND_R4_COPY as F } from '@/lib/find-r4'
import { ME_PROFILE_COPY as C, PROFILE_COPY as P, followersWord } from '@/lib/format'
import { orNotFound, requireOnboarded } from '@/web/guards'
import { ask } from '@/web/ask'
import { getClientContext, getPerson } from '@/api/sdk.gen'
import { PersonMessageButton } from './person-message'

export const metadata = { title: `${F.title} · Vamoverse` }
export const dynamic = 'force-dynamic'

export default async function PlayerPage({ params, searchParams }: { params: Promise<{ userId: string }>; searchParams?: Promise<{ from?: string }> }) {
  const actor = await requireOnboarded()
  const { userId } = await params
  const profile = await orNotFound(ask(getPerson, { path: { userId } }))
  if (profile.target.kind === 'provider' && profile.target.slug) redirect(`/p/${profile.target.slug}`)
  const from = safeFrom((await searchParams)?.from)
  if (actor.providerId && actor.userId !== profile.userId && profile.blocked === 'none') {
    const student = await ask(getClientContext, { path: { userId } }).then((c) => c.client).catch(() => null)
    if (student) redirect(withFrom(`/people/${student.playerId}`, from ?? '/find'))
  }
  const back = backTo(from, { href: '/find', label: F.title }, { '/me/following': C.following, '/me/followers': C.followers, '/me/connected': C.connected })
  const family = profile.childCount === null ? null : profile.childCount === 1 ? P.kid : P.kids.replace('{n}', String(profile.childCount))
  const labels = [profile.roleLabel, profile.ratingText, profile.city, family].filter((v): v is string => v !== null && v !== '')
  const blocked = profile.blocked !== 'none'
  const state = profile.follow.following
  const isSelf = actor.userId === profile.userId
  const invitePlayers = !isSelf && !blocked && profile.invite ? profile.invite.players : []
  const targets = invitePlayers.length > 0 ? await inviteTargets(invitePlayers.map((p) => p.playerId)) : []
  return (
    <div className="min-h-[100dvh] bg-[#F5F6F6] md:min-h-screen">
    <div className="bg-[linear-gradient(135deg,#24473B,#54786A)] px-[18px] pb-10 pt-4 sm:px-8">
      <div className="mx-auto w-full max-w-[656px]">
        <div className="mb-4 flex items-center justify-between">
          <a href={back.href} data-log="person.back" aria-label={back.label}
            className="flex h-11 w-11 items-center justify-center rounded-full text-white">
            <ChevronLeft className="h-6 w-6" aria-hidden />
          </a>
          {!isSelf && !blocked && state && (
            <FollowButton userId={profile.userId} name={profile.name} variant="corner" log="person.follow"
              initial={{ following: profile.follow.following, followedBy: profile.follow.followedBy, connected: profile.follow.connected }} />
          )}
        </div>
        <div className="flex items-center gap-4">
          {isSelf ? (
            <Avatar name={profile.name} photoUrl={profile.photoUrl} size={84} shape="round" className="shrink-0 ring-2 ring-white" />
          ) : (
            <PhotoZoom name={profile.name} photoUrl={profile.photoUrl} size={84} className="ring-2 ring-white" log="person.photo" />
          )}
          <div className="min-w-0">
            <h1 className="truncate text-[24px] font-[650] leading-tight tracking-[-0.01em] text-white">{profile.name}</h1>
            <p className="mt-0.5 truncate text-[15px] text-white/[0.87]">@{profile.username}</p>
          </div>
        </div>
        {profile.followCounts !== null && (
          <p className="mt-3 flex items-center gap-4 text-white">
            <span><span className="text-[18px] font-bold">{profile.followCounts.following}</span> <span className="text-[14px]">{C.following}</span></span>
            <span><span className="text-[18px] font-bold">{profile.followCounts.followers}</span> <span className="text-[14px]">{followersWord(profile.followCounts.followers)}</span></span>
          </p>
        )}
        {profile.aboutMe ? (
          <p className="mt-3 whitespace-pre-line text-[15px] leading-snug text-white">{profile.aboutMe}</p>
        ) : null}
        {labels.length > 0 && (
          <ul className="mt-3 flex flex-wrap gap-2" aria-label="About">
            {labels.map((label) => (
              <li key={label} className="flex h-[26px] items-center rounded-[14px] bg-white/10 px-3 text-[13px] font-medium text-white">{label}</li>
            ))}
          </ul>
        )}
        {!isSelf && (blocked ? (
          <div className="mt-4 flex gap-2.5">
            <FollowButton userId={profile.userId} name={profile.name} variant="header" log="person.follow" blocked
              initial={{ following: profile.follow.following, followedBy: profile.follow.followedBy, connected: profile.follow.connected }} />
          </div>
        ) : invitePlayers.length > 0 ? (
          <div className="mt-4 flex gap-2.5">
            <PersonMessageButton userId={profile.userId} white />
            <InviteWhoToSession players={invitePlayers} targets={targets}
              className="flex h-11 min-w-0 flex-1 items-center justify-center rounded-full bg-white/15 px-4 text-[15px] font-semibold text-white md:max-w-[205px]" />
          </div>
        ) : state ? (
          <div className="mt-4 flex gap-2.5">
            <PersonMessageButton userId={profile.userId} white />
          </div>
        ) : (
          <div className="mt-4 flex gap-2.5">
            <FollowButton userId={profile.userId} name={profile.name} variant="header" log="person.follow"
              initial={{ following: profile.follow.following, followedBy: profile.follow.followedBy, connected: profile.follow.connected }} />
            <PersonMessageButton userId={profile.userId} />
          </div>
        ))}
      </div>
    </div>
    {profile.children !== null && profile.children.length > 0 && (
      <div className="-mt-5 rounded-t-[22px] bg-[#F5F6F6] px-4 pb-8 pt-5">
        <div className="mx-auto w-full max-w-[656px]">
          <h2 className="mb-2 text-[17px] font-[650] text-[#1D2124]">{P.children}</h2>
          <ul className="overflow-hidden rounded-2xl bg-white py-2">
            {profile.children.map((p, i) => (
              <li key={p.playerId}>
                {i > 0 && <div className="ml-[62px] border-t border-[#ECEEEE]" aria-hidden />}
                <Link href={`/people/${p.playerId}`} data-log="person.child" className="flex min-h-[56px] items-center gap-3 px-4 py-2">
                  <Avatar name={p.name} photoUrl={p.photoUrl} size={36} shape="round" className="shrink-0" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[17px] text-[#1D2124]">{p.name.trim().split(/\s+/)[0] || p.name}</span>
                    <span className="block truncate text-[13px] text-[#646B6F]">{p.line}</span>
                  </span>
                  <ChevronRight className="h-5 w-5 shrink-0 text-[#B9BFC2]" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </div>
    )}
    </div>
  )
}
