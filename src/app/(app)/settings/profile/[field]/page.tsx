import { notFound } from 'next/navigation'
import { EmeraldPage } from '@/components/emerald/page'
import { EpBackLink } from '@/components/me-settings/ep-parts'
import { PROFILE_COPY, SETTINGS_PAGE_COPY } from '@/lib/format'
import { MY_PAGE_ORIGIN } from '@/lib/my-page'
import { PROFILE_PATH, profileLeafOf, type ProfileLeaf } from '@/lib/profile-leaves'
import { requireOnboarded } from '@/web/guards'
import { ask } from '@/web/ask'
import { getAccount } from '@/api/sdk.gen'
import { settingsBoundary } from '../../boundary'
import { AutosaveText } from '../autosave-text'

const C = PROFILE_COPY

export default async function ProfileLeafPage({ params, searchParams }: { params: Promise<{ field: string }>; searchParams: Promise<{ from?: string }> }) {
  const leaf = profileLeafOf((await params).field)
  if (!leaf) notFound()
  const actor = await requireOnboarded()
  const { from } = await searchParams
  const origin = from === MY_PAGE_ORIGIN ? MY_PAGE_ORIGIN : null
  const boundary = await settingsBoundary()
  const account = await ask(getAccount, {})
  const fields: Record<ProfileLeaf, { label: string; initial: string; type?: 'text' | 'email'; prefix?: string; autoComplete: string; hint?: string }> = {
    name: { label: C.name, initial: account.displayName || actor.displayName, autoComplete: 'name' },
    username: { label: C.usernameLabel, initial: account.username ?? '', prefix: '@', autoComplete: 'username' },
    city: { label: C.city, initial: account.city ?? '', autoComplete: 'address-level2' },
    email: { label: C.email, initial: account.email ?? '', type: 'email', autoComplete: 'email', hint: C.emailHint },
  }
  const field = fields[leaf]
  return (
    <EmeraldPage title={field.label} size="default" titleSize="default" back={<EpBackLink href={`${PROFILE_PATH}${origin ? `?from=${origin}` : ''}`} label={SETTINGS_PAGE_COPY.profile} />}>
      <AutosaveText key={boundary ?? ''} boundary={boundary} field={leaf} label={field.label} initial={field.initial} logKey={`profile.${leaf}`} type={field.type} prefix={field.prefix} autoComplete={field.autoComplete} hint={field.hint} />
    </EmeraldPage>
  )
}
