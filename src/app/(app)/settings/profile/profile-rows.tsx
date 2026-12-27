import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import { AccountPhoto } from '@/components/photo-sheet'
import { ME_PROFILE_COPY, PROFILE_COPY as C } from '@/lib/format'
import { mobileHref, profileLeafHref } from '@/lib/profile-leaves'
import { ProfileVisibilitySwitch } from './visibility-switches'

export const PLAYER_PROFILE_PATH = '/settings/profile/player'
export const CREDENTIALS_PATH = '/settings/profile/credentials'
export const OPEN_CLASSES_PATH = '/settings/profile/open-classes'
export const FAMILY_PATH = '/settings/family'

const CARD = "rounded-2xl bg-white [&>li]:relative [&>li:not(:last-child)]:after:pointer-events-none [&>li:not(:last-child)]:after:absolute [&>li:not(:last-child)]:after:bottom-0 [&>li:not(:last-child)]:after:left-4 [&>li:not(:last-child)]:after:right-0 [&>li:not(:last-child)]:after:h-px [&>li:not(:last-child)]:after:bg-[#ECEEEE] [&>li:not(:last-child)]:after:content-['']"

function ProfileRow({ href, title, value, dataLog }: { href: string; title: string; value?: string | null; dataLog?: string }) {
  return (
    <Link href={href} data-log={dataLog} className="flex min-h-[56px] items-center gap-3 pl-4 pr-4">
      <span className="shrink-0 text-[17px] text-[#1D2124]">{title}</span>
      <span className="min-w-0 flex-1 truncate text-right text-[15px] text-[#646B6F]">{value}</span>
      <ChevronRight className="h-5 w-5 shrink-0 text-[#B9BFC2]" aria-hidden />
    </Link>
  )
}

type SwitchKey = 'aboutMe' | 'city' | 'rating' | 'family' | 'followCounts' | 'prices' | 'homeCourts' | 'credentials' | 'openClasses'

function SwitchRow({ href, title, value, dataLog, switchKey, visible }: { href: string; title: string; value: string | null; dataLog?: string; switchKey: SwitchKey; visible: boolean | null }) {
  return (
    <div className="flex min-h-[56px] flex-wrap items-stretch gap-3 pr-4">
      <Link href={href} data-log={dataLog} className="flex max-w-full min-w-48 flex-1 items-center gap-3 py-2 pl-4">
        <span className="shrink-0 text-[17px] text-[#1D2124]">{title}</span>
        <span className="min-w-0 flex-1 truncate text-right text-[15px] text-[#646B6F]">{value}</span>
        <ChevronRight className="h-5 w-5 shrink-0 text-[#B9BFC2]" aria-hidden />
      </Link>
      {visible !== null && (
        <span className="flex shrink-0 items-center gap-3 py-2">
          <span className="h-[25px] w-px shrink-0 bg-[#ECEEEE]" aria-hidden />
          <ProfileVisibilitySwitch switchKey={switchKey} initial={visible} label={title} />
        </span>
      )}
    </div>
  )
}

export function ProfileRows({ boundary, name, username, about, city, photoUrl, phone, email, rating, ratingHref, prices, courts, credentials, classes, kidCount, from, switches, ratingNote }: {
  boundary: string | null; name: string; username: string | null; about: string | null; city: string | null; photoUrl: string | null; phone: string | null; email: string | null
  rating: string | null; ratingHref: string
  prices: { title: string; value: string | null } | null; courts: { value: string | null } | null; credentials: { value: string | null } | null; classes: { value: string | null } | null
  kidCount: number; from: string | null; switches: Record<string, boolean>; ratingNote: string | null
}) {
  const familyValue = kidCount === 1 ? C.kid : kidCount > 1 ? C.kids.replace('{n}', String(kidCount)) : null
  return (
    <div className="space-y-5">
      <div className="flex justify-center pb-2 pt-1">
        <AccountPhoto key={boundary ?? ''} boundary={boundary} name={name} photoUrl={photoUrl} />
      </div>
      <ul aria-label={ME_PROFILE_COPY.editProfile} className={CARD}>
        <li><ProfileRow href={profileLeafHref('name', from)} title={C.name} value={name} dataLog="profile.name" /></li>
        <li><ProfileRow href={profileLeafHref('username', from)} title={C.usernameLabel} value={username ? `@${username}` : C.add} dataLog="profile.username" /></li>
      </ul>
      <p className="px-4 text-[13px] text-[#646B6F]">{C.everyoneSees}</p>
      <div className="space-y-2">
        <ul aria-label={C.about} className={CARD}>
          <li><SwitchRow href={profileLeafHref('about', from)} title={C.about} value={about || C.add} dataLog="profile.about" switchKey="aboutMe" visible={about ? switches.aboutMe ?? null : null} /></li>
          <li><SwitchRow href={profileLeafHref('city', from)} title={C.city} value={city || C.add} dataLog="profile.city" switchKey="city" visible={city ? switches.city ?? null : null} /></li>
          <li><SwitchRow href={ratingHref} title={C.rating} value={rating ?? C.add} dataLog="profile.rating" switchKey="rating" visible={rating ? switches.rating ?? null : null} /></li>
          <li><SwitchRow href={FAMILY_PATH} title={C.family} value={familyValue ?? C.add} dataLog="profile.family" switchKey="family" visible={familyValue ? switches.family ?? null : null} /></li>
          <li>
            <div className="flex min-h-[56px] items-center gap-3 px-4 py-2">
              <span className="min-w-0 flex-1 text-[17px] text-[#1D2124]">{C.followingFollowers}</span>
              <ProfileVisibilitySwitch switchKey="followCounts" initial={switches.followCounts ?? true} label={C.followingFollowers} />
            </div>
          </li>
        </ul>
        {switches.city === false && city && <p className="px-4 text-[13px] text-[#646B6F]">{C.cityOffNote}</p>}
        {switches.rating === false && rating && ratingNote && <p className="px-4 text-[13px] text-[#646B6F]">{C.ratingOffNote}</p>}
      </div>
      {prices && (
        <ul aria-label={prices.title} className={CARD}>
          <li><SwitchRow href="/me/prices" title={prices.title} value={prices.value ?? C.add} dataLog="profile.prices" switchKey="prices" visible={prices.value ? switches.prices ?? null : null} /></li>
          {courts && <li><SwitchRow href="/settings/coaching/courts" title={C.homeCourts} value={courts.value ?? C.add} dataLog="profile.courts" switchKey="homeCourts" visible={courts.value ? switches.homeCourts ?? null : null} /></li>}
          {credentials && <li><SwitchRow href={CREDENTIALS_PATH} title={C.credentials} value={credentials.value ?? C.add} dataLog="profile.credentials" switchKey="credentials" visible={credentials.value ? switches.credentials ?? null : null} /></li>}
          {classes && <li><SwitchRow href={OPEN_CLASSES_PATH} title={C.openClasses} value={classes.value ?? C.add} dataLog="profile.classes" switchKey="openClasses" visible={classes.value ? switches.openClasses ?? null : null} /></li>}
        </ul>
      )}
      <div className="space-y-2">
        <ul aria-label={C.phone} className={CARD}>
          {phone && <li><ProfileRow href={mobileHref(from)} title={C.phone} value={phone} dataLog="profile.mobile" /></li>}
          <li><ProfileRow href={profileLeafHref('email', from)} title={C.email} value={email || C.add} dataLog="profile.email" /></li>
        </ul>
        <p className="px-4 text-[13px] text-[#646B6F]">{C.contactOnlyYou}</p>
      </div>
    </div>
  )
}
