import Link from 'next/link'
import { ChevronRight, Pencil, Share2 } from 'lucide-react'
import { Avatar } from '@/components/avatar'
import { BackLink } from '@/components/back-to-me'
import { ME_PROFILE_COPY as C, followersWord } from '@/lib/format'

export interface MeTile {
  key: string
  href: string
  icon: React.ComponentType<{ className?: string }>
  title: string
  fact: string
  log: string
}

export interface MeRow {
  href: string
  icon: React.ComponentType<{ className?: string }>
  title: string
  value?: string | null
  log?: string
}

export function tileFact(count: number, word: string, when: string): string {
  const full = `${count} · ${word} ${when}`
  return full.length > 18 ? `${count} · ${when}` : full
}

export function MeHeader({ name, username, photoUrl, intro, addIntroHref, labels, tiles, counts, back }: {
  name: string
  username: string | null
  photoUrl: string | null
  intro: string | null
  addIntroHref: string | null
  labels: string[]
  tiles: MeTile[]
  counts: { following: number; followers: number; connected: number; newFollowers: number } | null
  back?: { href: string; label: string } | null
}) {
  const showCounts = counts !== null
  return (
    <div className="bg-[linear-gradient(135deg,#24473B,#54786A)] px-[18px] pb-10 pt-6 sm:px-8">
      <div className="mx-auto w-full max-w-[656px]">
        {back && <div className="mb-2"><BackLink href={back.href} label={back.label} round /></div>}
        <div className="flex items-center gap-4">
          <Avatar name={name} photoUrl={photoUrl} size={84} shape="round" className="shrink-0 ring-2 ring-white" />
          <div className="min-w-0">
            <p className="truncate text-[24px] font-[650] leading-tight tracking-[-0.01em] text-white">{name}</p>
            {username && <p className="mt-0.5 truncate text-[15px] text-white/[0.87]">@{username}</p>}
          </div>
        </div>
        {showCounts && (
          <p className="mt-3 flex items-center gap-4 text-white">
            <Link href="/me/following" prefetch={false} data-log="me.following" className="flex min-h-11 items-center"><span><span className="text-[18px] font-bold">{counts.following}</span> <span className="text-[14px]">{C.following}</span></span></Link>
            <Link href="/me/followers" prefetch={false} data-log="me.followers" className="flex min-h-11 items-center"><span><span className="text-[18px] font-bold">{counts.followers}</span> <span className="text-[14px]">{followersWord(counts.followers)}</span>{counts.newFollowers > 0 && <span className="ml-1.5 inline-block h-1.5 w-1.5 rounded-full bg-[#FF8F7D]" aria-label="New followers" />}</span></Link>
            <Link href="/me/connected" prefetch={false} data-log="me.connected" className="flex min-h-11 items-center"><span><span className="text-[18px] font-bold">{counts.connected}</span> <span className="text-[14px]">{C.connected}</span></span></Link>
          </p>
        )}
        {intro ? (
          <p className="mt-3 whitespace-pre-line text-[15px] leading-snug text-white">{intro}</p>
        ) : addIntroHref ? (
          <Link href={addIntroHref} data-log="me.addIntro" className="mt-3 inline-block min-h-11 py-2.5 text-[15px] leading-snug text-white">{C.addIntro}</Link>
        ) : null}
        {labels.length > 0 && (
          <ul className="mt-3 flex flex-wrap gap-2" aria-label="About">
            {labels.map((label) => (
              <li key={label} className="flex h-[26px] items-center rounded-[14px] bg-white/10 px-3 text-[13px] font-medium text-white">{label}</li>
            ))}
          </ul>
        )}
        <div className="mt-4 grid grid-cols-[1.23fr_1fr] gap-2 sm:max-w-[420px]">
          <Link href="/settings/profile?from=me" data-log="me.editProfile" className="flex h-11 items-center justify-center gap-2 rounded-[22px] bg-white/15 text-sm font-medium text-white">
            <Pencil className="h-[17px] w-[17px] max-[370px]:hidden" aria-hidden />
            <span>{C.editProfile}</span>
          </Link>
          <Link href="/me/share" data-log="me.share" className="flex h-11 items-center justify-center gap-2 rounded-[22px] bg-white/15 text-sm font-medium text-white">
            <Share2 className="h-[17px] w-[17px] max-[370px]:hidden" aria-hidden />
            <span>{C.share}</span>
          </Link>
        </div>
        {tiles.length > 0 && (
          <div className="mt-[18px] grid grid-cols-2 gap-3 sm:max-w-[560px]">
            {tiles.map((tile) => (
              <Link key={tile.key} href={tile.href} data-log={tile.log} className="flex min-h-[59px] min-w-0 items-start gap-2.5 rounded-[14px] bg-white/[0.12] px-3.5 py-2">
                <tile.icon className="h-5 w-5 shrink-0 text-white" />
                <span className="min-w-0">
                  <span className="block truncate text-[15px] font-semibold leading-tight text-white">{tile.title}</span>
                  <span className="block line-clamp-2 text-xs leading-snug text-white/80">{tile.fact}</span>
                </span>
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

export function MeSheet({ cards }: { cards: MeRow[][] }) {
  return (
    <div className="-mt-5 flex-1 rounded-t-[22px] bg-[#F5F6F6] px-[17px] pb-8 pt-5">
      <div className="mx-auto w-full max-w-[656px] space-y-5">
        {cards.map((rows, i) => (
          <ul key={i} className="rounded-2xl bg-white [&>li]:relative [&>li:not(:last-child)]:after:pointer-events-none [&>li:not(:last-child)]:after:absolute [&>li:not(:last-child)]:after:bottom-0 [&>li:not(:last-child)]:after:left-[54px] [&>li:not(:last-child)]:after:right-0 [&>li:not(:last-child)]:after:h-px [&>li:not(:last-child)]:after:bg-[#ECEEEE] [&>li:not(:last-child)]:after:content-['']">
            {rows.map((row) => (
              <li key={row.title}>
                <Link href={row.href} data-log={row.log} className="flex min-h-[56px] items-center gap-3 px-4">
                  <row.icon className="h-6 w-6 shrink-0 text-[#1D2124]" aria-hidden />
                  <span className="max-w-full flex-none truncate text-[17px] text-[#1D2124]">{row.title}</span>
                  {row.value && <span className="min-w-0 flex-1 truncate text-right text-[15px] text-[#646B6F]">{row.value}</span>}
                  <ChevronRight className="h-5 w-5 shrink-0 text-[#B9BFC2]" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        ))}
      </div>
    </div>
  )
}
