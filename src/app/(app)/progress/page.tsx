import Link from 'next/link'
import { ChevronRight, Tent, Trophy, Users } from 'lucide-react'
import { BallGlyph, RacketGlyph } from '@/components/session-kind-icon'
import { Avatar } from '@/components/avatar'
import { TYPE_FILL, TYPE_TEXT } from '@/lib/calendar-type-color'
import { ME_TABS_COPY, PROGRESS_COPY as C, SKILLS } from '@/lib/format'
import { cn } from '@/lib/utils'
import { requireOnboarded } from '@/web/guards'
import { ask, everything } from '@/web/ask'
import { getProgress, listBookings, listLessons, listPlayers } from '@/api/sdk.gen'
import { ProfileShell } from '../settings/profile/profile-shell'
import { ProgressChart } from './chart'
import { ProgressPicker } from './picker'

const DEAD = new Set(['cancelled', 'late_cancelled', 'declined', 'expired'])

const KIND_ICON = { lesson: RacketGlyph, group: Users, hitting: BallGlyph, camp: Tent, tournament: Trophy } as const
type KindKey = keyof typeof KIND_ICON

const kindOf = (kind: string): KindKey =>
  kind === 'private' ? 'lesson' : kind === 'hitting' ? 'hitting' : kind === 'camp' ? 'camp' : kind === 'tournament' ? 'tournament' : 'group'

const CARD = "rounded-2xl bg-white [&>li]:relative [&>li:not(:last-child)]:after:pointer-events-none [&>li:not(:last-child)]:after:absolute [&>li:not(:last-child)]:after:bottom-0 [&>li:not(:last-child)]:after:left-[68px] [&>li:not(:last-child)]:after:right-0 [&>li:not(:last-child)]:after:h-px [&>li:not(:last-child)]:after:bg-[#ECEEEE] [&>li:not(:last-child)]:after:content-['']"

export default async function ProgressPage({ searchParams }: { searchParams: Promise<{ k?: string | string[] }> }) {
  const actor = await requireOnboarded()
  const { k } = await searchParams
  const key = Array.isArray(k) ? k[0] : k
  const family = await ask(listPlayers, {}).then((answer) => answer.items)
  const me = family.find((p) => p.id === actor.playerId)
  const kids = family.filter((p) => p.id !== actor.playerId)
  const selfTaken = kids.length > 0 && me ? (await everything(listBookings, { query: { scope: 'past' } })).some((b) => b.playerId === me.id && !DEAD.has(b.status)) : false
  const people = selfTaken && me ? [...kids, me] : kids.length > 0 ? kids : me ? [me] : []
  const selected = people.find((p) => p.id === key) ?? people[0] ?? null
  const progress = selected ? await ask(getProgress, { path: { playerId: selected.id } }) : null
  const history = selected ? await ask(listLessons, { path: { playerId: selected.id }, query: { limit: 5 } }).then((answer) => answer.items) : []
  const past = history.length > 0 ? await everything(listBookings, { query: { scope: 'past' } }) : []
  const bookingOf = new Map(past.filter((b) => !DEAD.has(b.status)).map((b) => [`${b.sessionId}:${b.playerId}`, b.id]))
  const first = (name: string) => name.trim().split(/\s+/)[0] || name
  const bySkill = new Map((progress?.axes ?? []).map((a) => [a.skill, a]))
  const rated = SKILLS.map((skill) => bySkill.get(skill)).filter((a) => a?.tier != null)
  const tiers = rated.map((a) => a!.tier!)
  const varied = tiers.length >= 2 && !tiers.every((t) => t === tiers[0])
  const best = varied ? rated.reduce((a, b) => (b!.tier! > a!.tier! ? b : a)) : null
  const weak = varied ? rated.reduce((a, b) => (b!.tier! <= a!.tier! ? b : a)) : null
  const isKid = selected != null && selected.id !== actor.playerId
  return (
    <ProfileShell title={C.title} backHref="/me" backLabel={ME_TABS_COPY.me}>
      {isKid && <p className="pb-1 text-center text-[12px] text-[#646B6F]">{selected.displayName}</p>}
      {kids.length > 0 && (
        <div className="flex flex-wrap justify-start gap-2" role="group" aria-label={C.title}>
          {kids.map((p) => (
            <Link key={p.id} href={`/progress?k=${p.id}`} aria-current={p.id === selected?.id || undefined} data-log="progress.switch"
              className={cn('relative flex h-10 shrink-0 items-center gap-2 rounded-[10px] border px-3 text-sm font-semibold before:absolute before:-inset-y-[2px] before:inset-x-0 before:content-[\'\']', p.id === selected?.id ? 'border-transparent bg-emerald-pearl-emerald-green text-white' : 'border-emerald-pearl-jade-mint/30 bg-white text-emerald-pearl-text-on-white')}>
              <Avatar name={p.displayName} photoUrl={p.photoUrl} size={24} shape="round" />
              {first(p.displayName)}
            </Link>
          ))}
          {selfTaken && me && (
            <Link key={me.id} href={`/progress?k=${me.id}`} aria-current={me.id === selected?.id || undefined} data-log="progress.switch"
              className={cn('relative flex h-10 shrink-0 items-center gap-2 rounded-[10px] border px-3 text-sm font-semibold before:absolute before:-inset-y-[2px] before:inset-x-0 before:content-[\'\']', me.id === selected?.id ? 'border-transparent bg-emerald-pearl-emerald-green text-white' : 'border-emerald-pearl-jade-mint/30 bg-white text-emerald-pearl-text-on-white')}>
              <Avatar name={me.displayName} photoUrl={me.photoUrl} size={24} shape="round" />
              {ME_TABS_COPY.me}
            </Link>
          )}
        </div>
      )}
      <section aria-label={C.title} className="rounded-2xl bg-white p-5">
        {rated.length > 0 ? (
          <>
            {best && weak && (
              <p className="text-center text-[15px] text-[#1D2124]">
                <strong className="font-semibold">{C.strongest}</strong> <span className="whitespace-nowrap">{`${best.label} ${best.tier}`}</span> · <strong className="font-semibold">{C.needsWork}</strong> <span className="whitespace-nowrap">{`${weak.label} ${weak.tier}`}</span>
              </p>
            )}
            <div className={best && weak ? 'mt-2' : undefined}><ProgressChart axes={progress?.axes ?? []} /></div>
          </>
        ) : (
          <p className="py-4 text-center text-sm text-[#646B6F]">{history.length > 0 ? C.noLevelsYet : C.levelsLine}</p>
        )}
      </section>
      {history.length > 0 && (
        <section aria-label={C.history}>
          <h2 className="px-4 pb-2 text-sm font-semibold text-[#646B6F]">{C.history}</h2>
          <ul className={CARD}>
            {history.map((row) => {
              const kind = kindOf(row.kind)
              const Icon = KIND_ICON[kind]
              const booking = bookingOf.get(`${row.sessionId}:${row.playerId}`)
              return (
                <li key={`${row.sessionId}:${row.playerId}`}>
                  <Link href={booking ? `/sessions/detail?side=play&session=${row.sessionId}&booking=${booking}` : '/sessions'} data-log="progress.history"
                    className="flex min-h-[64px] w-full items-center gap-3 px-4 py-2 text-left">
                    <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${TYPE_FILL[kind]} ${TYPE_TEXT[kind]}`} aria-hidden>
                      <Icon className="h-5 w-5" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[16px] font-semibold text-[#1D2124]">{`${row.dateText} · ${row.title}`}</span>
                      {row.workedOnText && <span className="block truncate text-[13px] text-[#646B6F]">{row.workedOnText.replace(/, /g, ' · ')}</span>}
                      {row.recapPreview && <span className="block truncate text-[13px] text-[#646B6F] md:whitespace-normal">{row.recapPreview}</span>}
                    </span>
                    <ChevronRight className="h-5 w-5 shrink-0 text-[#B9BFC2]" aria-hidden />
                  </Link>
                </li>
              )
            })}
            <li>
              <Link href="/sessions" data-log="progress.seeAll" className="flex min-h-[56px] w-full items-center gap-3 px-4">
                <span className="min-w-0 flex-1 truncate text-[17px] text-[#1D2124]">{C.seeAll}</span>
                <ChevronRight className="h-5 w-5 shrink-0 text-[#B9BFC2]" aria-hidden />
              </Link>
            </li>
          </ul>
        </section>
      )}
      {kids.length > 0 && !key && <ProgressPicker kids={[...kids, ...(selfTaken && me ? [me] : [])].map((p) => ({ id: p.id, displayName: p.displayName, photoUrl: p.photoUrl }))} />}
    </ProfileShell>
  )
}
