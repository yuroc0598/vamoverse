import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import { Avatar } from '@/components/avatar'
import { COACHES_COPY as C, ME_TABS_COPY } from '@/lib/format'
import { viewerTimeZone } from '@/lib/viewer-time-zone'
import { requireOnboarded } from '@/web/guards'
import { ask } from '@/web/ask'
import { listMyCoaches } from '@/api/sdk.gen'
import { ProfileShell } from '../settings/profile/profile-shell'
import { CoachMessageButton } from './coach-buttons'

function nextWhen(when: number, timeZone: string): string {
  const date = new Date(when)
  const day = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short' }).format(date)
  const month = new Intl.DateTimeFormat('en-US', { timeZone, month: 'short' }).format(date)
  const num = new Intl.DateTimeFormat('en-US', { timeZone, day: 'numeric' }).format(date)
  const time = new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit' }).format(date).replace(':00 ', ' ')
  return `${day}, ${month} ${num} at ${time}`
}

export default async function CoachesPage() {
  await requireOnboarded()
  const coaches = await ask(listMyCoaches).then((answer) => answer.items)
  if (coaches.length === 0) {
    return (
      <ProfileShell title={C.title} backHref="/me" backLabel={ME_TABS_COPY.me}>
        <p className="px-4 text-[13px] text-[#646B6F]">{C.empty}</p>
        <Link href="/find" data-log="coaches.find" className="flex h-12 w-full items-center justify-center rounded-xl bg-[#4F7463] px-4 text-[15px] font-semibold text-white">{C.findCoach}</Link>
      </ProfileShell>
    )
  }
  const timeZone = await viewerTimeZone()
  return (
    <ProfileShell title={C.title} backHref="/me" backLabel={ME_TABS_COPY.me}>
      <ul aria-label={C.title} className="divide-y divide-[#ECEEEE] rounded-2xl bg-white">
        {coaches.map((coach) => {
          const next = coach.nextLesson ? +new Date(coach.nextLesson.startsAt) : undefined
          const tail = coach.nextLesson?.childName ?? (next !== undefined && coach.prepaidLeft > 0 ? C.prepaidLeft.replace('{n}', String(coach.prepaidLeft)) : null)
          return (
            <li key={coach.providerId} className="space-y-3 p-4">
              <Link href={`/p/${coach.slug}`} data-log="coaches.open" className="flex items-center gap-3">
                <Avatar name={coach.name} photoUrl={coach.photoUrl} size={48} shape="round" className="shrink-0" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[17px] text-[#1D2124]">{coach.name}</span>
                  <span className="block text-[15px] text-[#646B6F]">{coach.offersCoaching ? C.coach : C.hitter}</span>
                  {next !== undefined && (
                    <span className="block text-[15px] text-[#646B6F]">{C.next.replace('{when}', nextWhen(next, timeZone))}{tail ? <> · <span className="whitespace-nowrap">{tail}</span></> : ''}</span>
                  )}
                </span>
                <ChevronRight className="h-5 w-5 shrink-0 text-[#B9BFC2]" aria-hidden />
              </Link>
              <div className="flex gap-2">
                <Link href={coach.bookPath} data-log="coaches.book" className="relative flex h-9 flex-1 items-center justify-center rounded-full bg-[#4F7463] px-4 text-sm font-semibold text-white before:absolute before:-inset-y-[4px] before:inset-x-0 before:content-['']">{C.book}</Link>
                {coach.messagePath ? (
                  <Link href={coach.messagePath} data-log="coaches.message" className="relative flex h-9 flex-1 items-center justify-center rounded-full bg-[#E8F0EB] px-4 text-sm font-semibold text-[#24473B] before:absolute before:-inset-y-[4px] before:inset-x-0 before:content-['']">{C.message}</Link>
                ) : (
                  <CoachMessageButton providerId={coach.providerId} />
                )}
              </div>
            </li>
          )
        })}
      </ul>
    </ProfileShell>
  )
}
