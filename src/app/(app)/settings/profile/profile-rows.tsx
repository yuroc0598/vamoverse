import Link from 'next/link'
import { ChevronRight, UserPlus } from 'lucide-react'
import { HUB_ICON, HUB_ROW, HubBlock, HubItem } from '@/components/hub-rows'
import { AccountPhoto } from '@/components/photo-sheet'
import { ACCOUNT_COPY, PROFILE_COPY as C } from '@/lib/format'
import { accountInput, cityNormalize, cityProblem, emailNormalize, emailProblem, nameNormalize, nameProblem, usernameNormalize, usernameProblem } from '@/lib/profile-fields'
import { AutosaveText } from './autosave-text'

export const PLAYER_PROFILE_PATH = '/settings/profile/player'
export const PASSWORD_PATH = '/settings/account'
const chevron = <ChevronRight className="h-4 w-4 shrink-0 text-[#a8a9ae]" aria-hidden />
const ROW = `${HUB_ROW} items-center py-2.5 font-normal`

function Line({ title, value }: { title: string; value: string }) {
  return (
    <span className="min-w-0 flex-1">
      <span className="block text-[13px] text-[#66676c]">{title}</span>
      <span className="block truncate text-[15px] font-semibold">{value}</span>
    </span>
  )
}

export function ProfileRows({ boundary, name, username, city, photoUrl, phone, email, rating, ratingHref, addChildHref }: { boundary: string | null; name: string; username: string | null; city: string | null; photoUrl: string | null; phone: string | null; email: string | null; rating: string | null; ratingHref: string; addChildHref: string | null }) {
  return (
    <>
      <AccountPhoto key={boundary ?? ''} boundary={boundary} name={name} photoUrl={photoUrl} />
      <HubBlock label={C.title}>
        <HubItem><AutosaveText key={boundary ?? ''} boundary={boundary} read={(a) => String(a.displayName ?? '')} label={C.name} initial={name} logKey="profile.name" autoComplete="name" normalize={nameNormalize} validate={nameProblem} toInput={accountInput.name} /></HubItem>
        <HubItem><AutosaveText key={boundary ?? ''} boundary={boundary} read={(a) => String(a.username ?? '')} label={C.username} initial={username ?? ''} logKey="profile.username" prefix="@" normalize={usernameNormalize} validate={usernameProblem} toInput={accountInput.username} /></HubItem>
        <HubItem><AutosaveText key={boundary ?? ''} boundary={boundary} read={(a) => String(a.city ?? '')} label={C.city} initial={city ?? ''} logKey="profile.city" autoComplete="address-level2" normalize={cityNormalize} validate={cityProblem} toInput={accountInput.city} /></HubItem>
        <HubItem>
          <Link href={ratingHref} className={ROW} data-log="profile.rating">
            <Line title={C.rating} value={rating ?? C.addRating} />{chevron}
          </Link>
        </HubItem>
        {phone && <HubItem><div className="px-4 py-2.5" data-log="profile.mobile"><Line title={C.phone} value={phone} /></div></HubItem>}
        <HubItem><AutosaveText key={boundary ?? ''} boundary={boundary} read={(a) => String(a.email ?? '')} label={C.email} initial={email ?? ''} logKey="profile.email" type="email" autoComplete="email" normalize={emailNormalize} validate={emailProblem} toInput={accountInput.email} hint={C.emailHint} /></HubItem>
        <HubItem>
          <Link href={PASSWORD_PATH} className={ROW} data-log="profile.password">
            <span className="min-w-0 flex-1 text-[15px] font-semibold">{ACCOUNT_COPY.passwordTitle}</span>{chevron}
          </Link>
        </HubItem>
      </HubBlock>
      {addChildHref && (
        <HubBlock>
          <HubItem>
            <Link href={addChildHref} className={HUB_ROW} data-log="profile.addChild">
              <UserPlus className={HUB_ICON} aria-hidden />
              <span className="min-w-0 flex-1">{C.addChild}</span>{chevron}
            </Link>
          </HubItem>
        </HubBlock>
      )}
    </>
  )
}
