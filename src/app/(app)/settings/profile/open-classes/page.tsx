import { ME_LISTS_COPY, ME_PROFILE_COPY, PROFILE_COPY as C } from '@/lib/format'
import { requireOnboarded } from '@/web/guards'
import { ask } from '@/web/ask'
import { getCoachPage, listOfferings } from '@/api/sdk.gen'
import type { OfferingListRow } from '@/api/types.gen'
import { wrapLine } from '@/lib/detail-lines'
import { ProfileShell } from '../profile-shell'
import { EpListRowLink } from '../../../lessons/ep-rows'
import { ClassVisibilitySwitch } from '../visibility-switches'

function hrefOf(item: OfferingListRow): string {
  return item.type === 'event' ? `/events/${item.id}` : `/offerings/${item.id}`
}

export default async function OpenClassesPage() {
  const actor = await requireOnboarded()
  if (!actor.providerId) {
    return (
      <ProfileShell title={C.openClasses} backHref="/settings/profile" backLabel={ME_PROFILE_COPY.editProfile}>
        <p className="px-1 text-sm text-muted-foreground">{ME_LISTS_COPY.nothingYet}</p>
      </ProfileShell>
    )
  }
  const [current, state] = await Promise.all([ask(listOfferings, { query: { kind: 'lessons' } }).then((answer) => answer.current), ask(getCoachPage, {})])
  const hidden = new Set(state.hiddenOfferingIds)
  const classes = current.filter((item) => item.lessonType === 'group')
  return (
    <ProfileShell title={C.openClasses} backHref="/settings/profile" backLabel={ME_PROFILE_COPY.editProfile}>
      {classes.length === 0 ? (
        <p className="px-1 text-sm text-muted-foreground">{ME_LISTS_COPY.nothingYet}</p>
      ) : (
        <ul className="rounded-2xl bg-white [&>li]:relative [&>li:not(:last-child)]:after:pointer-events-none [&>li:not(:last-child)]:after:absolute [&>li:not(:last-child)]:after:bottom-0 [&>li:not(:last-child)]:after:left-4 [&>li:not(:last-child)]:after:right-0 [&>li:not(:last-child)]:after:h-px [&>li:not(:last-child)]:after:bg-[#ECEEEE] [&>li:not(:last-child)]:after:content-['']">
          {classes.map((item) => (
            <li key={`${item.type}:${item.id}`} className="flex items-center gap-3 pr-4">
              <div className="min-w-0 flex-1">
                <EpListRowLink href={hrefOf(item)} title={item.type === 'offering' ? item.displayTitle : item.title} lines={[wrapLine(item.summary)]} bold />
              </div>
              {item.type === 'offering' && (
                <>
                  <div className="h-6 w-px shrink-0 bg-[#ECEEEE]" aria-hidden />
                  <ClassVisibilitySwitch offeringId={item.id} initial={!hidden.has(item.id)} label={item.displayTitle} />
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </ProfileShell>
  )
}
