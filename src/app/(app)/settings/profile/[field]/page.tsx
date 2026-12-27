import { notFound } from 'next/navigation'
import { ME_PROFILE_COPY, PROFILE_COPY } from '@/lib/format'
import { MY_PAGE_ORIGIN } from '@/lib/my-page'
import { PROFILE_PATH, profileLeafOf, type ProfileLeaf } from '@/lib/profile-leaves'
import { requireOnboarded } from '@/web/guards'
import { ask } from '@/web/ask'
import { getAccount } from '@/api/sdk.gen'
import { settingsBoundary } from '../../boundary'
import { AutosaveText } from '../autosave-text'
import { ProfileShell } from '../profile-shell'

const C = PROFILE_COPY

export default async function ProfileLeafPage({ params, searchParams }: { params: Promise<{ field: string }>; searchParams: Promise<{ from?: string }> }) {
  const leaf = profileLeafOf((await params).field)
  if (!leaf) notFound()
  const actor = await requireOnboarded()
  const { from } = await searchParams
  const origin = from === MY_PAGE_ORIGIN || from === 'me' ? from : null
  const boundary = await settingsBoundary()
  const account = await ask(getAccount, {})
  const fields: Record<ProfileLeaf, { label: string; initial: string; type?: 'text' | 'email'; multiline?: boolean; prefix?: string; autoComplete: string; hint?: string }> = {
    name: { label: C.name, initial: account.displayName || actor.displayName, autoComplete: 'name' },
    username: { label: C.usernameLabel, initial: account.username ?? '', prefix: '@', autoComplete: 'username' },
    about: { label: C.about, initial: account.aboutMe ?? '', multiline: true, autoComplete: 'off' },
    city: { label: C.city, initial: account.city ?? '', autoComplete: 'address-level2' },
    email: { label: C.email, initial: account.email ?? '', type: 'email', autoComplete: 'email', hint: C.emailHint },
  }
  const field = fields[leaf]
  const back = { href: `${PROFILE_PATH}${origin ? `?from=${origin}` : ''}`, label: ME_PROFILE_COPY.editProfile }
  return (
    <ProfileShell title={field.label} backHref={back.href} backLabel={back.label}>
      <AutosaveText key={boundary ?? ''} boundary={boundary} field={leaf} label={field.label} initial={field.initial} logKey={`profile.${leaf}`} type={field.type} multiline={field.multiline} prefix={field.prefix} autoComplete={field.autoComplete} hint={field.hint} live={leaf === 'about'} max={leaf === 'about' ? 500 : undefined} savedWord={leaf === 'about' ? 'Saved' : 'Updated'} />
      <p className="pt-1 text-xs text-muted-foreground">{C.autosave}</p>
    </ProfileShell>
  )
}
