import { EmeraldPage, EpBarBack } from '@/components/emerald/page'
import { EpList, EpRow, EpSection } from '@/components/me-settings/ep-parts'
import { EP } from '@/components/emerald/styles'
import { PRIVACY_COPY as P, SETTINGS_PAGE_COPY as C } from '@/lib/format'
import { joinNames } from '@/lib/move-card-view'
import { cn } from '@/lib/utils'
import { requireOnboarded } from '@/web/guards'
import { ask } from '@/web/ask'
import { getAccount, getPrivacy } from '@/api/sdk.gen'
import { settingsBoundary } from '../boundary'
import { FindBySwitches, GroupNameSwitch } from './privacy-switches'

const LEVELS = new Set(['everyone', 'connections', 'none'])

export default async function PrivacyPage() {
  await requireOnboarded()
  const [account, privacy, boundary] = await Promise.all([
    ask(getAccount, {}).catch(() => null),
    ask(getPrivacy, {}).catch(() => null),
    settingsBoundary(),
  ])
  if (!account) {
    return (
      <EmeraldPage title={C.privacy} tone="bar" back={<EpBarBack href="/settings" label={C.title} data-log="me.subBack" />}>
        <section aria-label={C.privacy} />
      </EmeraldPage>
    )
  }
  const showName = typeof account.showNameInNewGroups === 'boolean' ? account.showNameInNewGroups : null
  const findBy = privacy && [privacy.findByPhone, privacy.findByName, privacy.findByUsername, privacy.findByEmail].every((v) => LEVELS.has(v))
    ? { phone: privacy.findByPhone, name: privacy.findByName, username: privacy.findByUsername, email: privacy.findByEmail }
    : null
  const switches = boundary && (showName !== null || findBy !== null)
  const kids = privacy && privacy.hasJunior && privacy.juniorNames.length ? `${P.kidsNever} ${joinNames(privacy.juniorNames.map((full) => full.split(' ')[0]))}.` : null
  return (
    <EmeraldPage title={C.privacy} tone="bar" back={<EpBarBack href="/settings" label={C.title} data-log="me.subBack" />}>
      <div data-settings-privacy className="space-y-5">
        <section aria-label={C.privacy}>
          <div className="rounded-2xl bg-white px-4">
            <EpList split="full">
              <li><EpRow href="/settings/privacy/find" title={P.findYou} value={P.choices[account.findVisibility]} chevron dataLog="privacy.findYou" /></li>
            </EpList>
          </div>
          {kids && <p className={cn('pt-1.5 text-[13px]', EP.text.secondary)}>{kids}</p>}
        </section>
        {switches && showName !== null && (
          <section aria-label={P.groupName}>
            <div className="rounded-2xl bg-white px-4">
              <EpList split="full">
                <li><GroupNameSwitch key={boundary ?? ''} boundary={boundary} initial={showName} /></li>
              </EpList>
            </div>
            <p className={cn('pt-1.5 text-[13px]', EP.text.secondary)}>{P.groupNameNote}</p>
          </section>
        )}
        {switches && findBy && (
          <EpSection title={P.howFind}>
            <div className="rounded-2xl bg-white px-4">
              <EpList split="full">
                <FindBySwitches key={boundary ?? ''} boundary={boundary} findBy={findBy}
                  values={{ phone: account.phoneText, name: account.displayName, username: account.username ? `@${account.username}` : null, email: account.email }} />
              </EpList>
            </div>
            <p className={cn('pt-1.5 text-[13px]', EP.text.secondary)}>{P.switchesNote}</p>
          </EpSection>
        )}
      </div>
    </EmeraldPage>
  )
}
