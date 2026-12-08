import { UserPlus } from 'lucide-react'
import { EpList, EpRow } from '@/components/me-settings/ep-parts'
import { AccountPhoto } from '@/components/photo-sheet'
import { PROFILE_COPY as C } from '@/lib/format'
import { mobileHref, profileLeafHref } from '@/lib/profile-leaves'

export const PLAYER_PROFILE_PATH = '/settings/profile/player'

export function ProfileRows({ boundary, name, username, city, photoUrl, phone, email, rating, ratingHref, addChildHref, from }: {
  boundary: string | null; name: string; username: string | null; city: string | null; photoUrl: string | null; phone: string | null; email: string | null
  rating: string | null; ratingHref: string; addChildHref: string | null; from: string | null
}) {
  return (
    <>
      <div className="flex justify-center pb-2 pt-1">
        <AccountPhoto key={boundary ?? ''} boundary={boundary} name={name} photoUrl={photoUrl} />
      </div>
      <EpList label={C.title}>
        <li><EpRow href={profileLeafHref('name', from)} title={C.name} value={name} chevron dataLog="profile.name" /></li>
        <li><EpRow href={profileLeafHref('username', from)} title={C.usernameLabel} value={username || C.none} chevron dataLog="profile.username" /></li>
        <li><EpRow href={profileLeafHref('city', from)} title={C.city} value={city || C.none} chevron dataLog="profile.city" /></li>
        <li><EpRow href={ratingHref} title={C.rating} value={rating ?? C.none} chevron dataLog="profile.rating" /></li>
        {phone && <li><EpRow href={mobileHref(from)} title={C.phone} value={phone} chevron dataLog="profile.mobile" /></li>}
        <li><EpRow href={profileLeafHref('email', from)} title={C.email} value={email || C.none} chevron dataLog="profile.email" /></li>
        {addChildHref && <li><EpRow href={addChildHref} icon={UserPlus} title={C.addChild} chevron dataLog="profile.addChild" /></li>}
      </EpList>
    </>
  )
}
