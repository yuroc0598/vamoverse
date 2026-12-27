import Link from 'next/link'
import { Search } from 'lucide-react'
import { Avatar } from '@/components/avatar'
import { FollowButton } from '@/components/follow-button'
import { withFrom } from '@/lib/back'
import { FOLLOW_COPY as C, ME_LISTS_COPY as L, ME_PROFILE_COPY as M } from '@/lib/format'
import { cn } from '@/lib/utils'
import type { FollowedPerson } from '@/api/types.gen'

export type FollowTab = 'following' | 'followers' | 'connected'

export type FollowCounts = { following: number; followers: number; connected: number }

const TABS: { key: FollowTab; label: string; href: string }[] = [
  { key: 'following', label: M.following, href: '/me/following' },
  { key: 'followers', label: M.followers, href: '/me/followers' },
  { key: 'connected', label: M.connected, href: '/me/connected' },
]

export function sortFollow(tab: FollowTab, items: readonly FollowedPerson[]): FollowedPerson[] {
  const byName = [...items].sort((a, b) => a.name.localeCompare(b.name))
  if (tab !== 'followers') return byName
  const fresh = items.filter((p) => p.isNew === true)
  const rest = byName.filter((p) => p.isNew !== true)
  return [...fresh, ...rest.sort((a, b) => Number(b.followedBy && !b.following) - Number(a.followedBy && !a.following))]
}

export function matchFollow(person: FollowedPerson, q: string): boolean {
  const needle = q.trim().toLowerCase()
  if (!needle) return true
  return person.name.toLowerCase().includes(needle) || (person.username ?? '').toLowerCase().includes(needle)
}

export function FollowList({ tab, items, q, counts }: { tab: FollowTab; items: readonly FollowedPerson[]; q: string; counts: FollowCounts }) {
  const shown = sortFollow(tab, items.filter((p) => matchFollow(p, q)))
  const seen = new Map<string, number>()
  for (const p of shown) seen.set(p.name, (seen.get(p.name) ?? 0) + 1)
  const empty = tab === 'following' ? C.emptyFollowing : tab === 'followers' ? C.emptyFollowers : C.emptyConnected
  return (
    <>
      <nav aria-label={M.following} className="flex rounded-2xl bg-white">
        {TABS.map((t) => (
          <Link key={t.key} href={q ? `${t.href}?q=${encodeURIComponent(q)}` : t.href} prefetch={false}
            aria-current={t.key === tab || undefined} data-log={`follow.tab.${t.key}`}
            className={cn('flex min-h-[52px] flex-1 flex-col items-center justify-center gap-1 px-2 text-center text-[13px]',
              t.key === tab ? 'font-semibold text-[#1D2124]' : 'text-[#646B6F]')}>
            <span>{t.label} {counts[t.key]}</span>
            <span aria-hidden className={cn('h-[3px] w-10 rounded-full', t.key === tab ? 'bg-[#4F7463]' : 'bg-transparent')} />
          </Link>
        ))}
      </nav>
      {items.length >= 11 && (
        <form method="get" role="search" className="rounded-2xl bg-white px-4 py-3">
          <label htmlFor="follow-search" className="sr-only">{L.search}</label>
          <div className="flex h-11 items-center gap-2">
            <Search className="h-[17px] w-[17px] shrink-0 text-[#565960]" aria-hidden />
            <input id="follow-search" name="q" type="search" defaultValue={q} placeholder={L.search} maxLength={80} autoComplete="off"
              className="min-w-0 flex-1 bg-transparent text-base text-[#1D2124] outline-none placeholder:text-[#565960]" />
          </div>
        </form>
      )}
      <div className="overflow-hidden rounded-2xl bg-white">
        {tab === 'connected' && <p className="px-4 pb-1 pt-3 text-[13px] text-[#646B6F]">{C.connectedCaption}</p>}
        {shown.length === 0 ? (
          <p className="px-4 py-6 text-[15px] text-[#646B6F]">{q ? L.noMatch : empty}</p>
        ) : (
          <ul className="py-2">
            {shown.map((p, i) => {
              const flagged = (p as FollowedPerson & { showUsername?: boolean }).showUsername === true && p.username ? `@${p.username}` : null
              const dup = flagged ?? ((seen.get(p.name) ?? 0) > 1 && p.username ? `@${p.username}` : null)
              const line = [p.roleLabel, p.city, dup].filter(Boolean).join(' · ')
              return (
                <li key={p.userId}>
                  {i > 0 && <div className="ml-4 border-t border-[#ECEEEE]" aria-hidden />}
                  <div className="flex min-h-[62px] items-center gap-3 px-4 py-2">
                    <Link href={withFrom(`/players/${p.userId}`, `/me/${tab}`)} prefetch={false} data-log="follow.open"
                      className="flex min-w-0 flex-1 items-center gap-3">
                      <Avatar name={p.name} photoUrl={p.photoUrl} size={42} shape="round" className="shrink-0" />
                      <span className="min-w-0 flex-1">
                        <span className="block text-[17px] font-semibold leading-snug text-[#1D2124]">
                          {p.name}
                        </span>
                        {line !== '' && <span className="block truncate text-sm text-[#646B6F]">{line}</span>}
                      </span>
                    </Link>
                    {p.isNew === true && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#FF8F7D]" aria-label="New" />}
                    <FollowButton userId={p.userId} name={p.name} variant="pill" log={`follow.${tab}`}
                      initial={{ following: p.following, followedBy: p.followedBy, connected: p.connected }} />
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </>
  )
}
