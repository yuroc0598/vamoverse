'use client'
import { useRouter } from 'next/navigation'
import { send } from '@/lib/client/actions'
import { setOpenClassVisibility, updateProfileVisibility } from '@/api/sdk.gen'
import { VisibilitySwitch } from './visibility-switch'

export function ProfileVisibilitySwitch({ switchKey, initial, label }: { switchKey: 'aboutMe' | 'city' | 'rating' | 'family' | 'followCounts' | 'prices' | 'homeCourts' | 'credentials' | 'openClasses'; initial: boolean; label: string }) {
  const router = useRouter()
  return (
    <VisibilitySwitch initial={initial} label={label} log={`profile.switch.${switchKey}`}
      save={async (visible) => {
        await send(updateProfileVisibility, { body: { [switchKey]: visible } })
        router.refresh()
      }} />
  )
}

export function ClassVisibilitySwitch({ offeringId, initial, label }: { offeringId: string; initial: boolean; label: string }) {
  const router = useRouter()
  return (
    <VisibilitySwitch initial={initial} label={label} log="profile.switch.class"
      save={async (visible) => {
        await send(setOpenClassVisibility, { path: { offeringId }, body: { visible } })
        router.refresh()
      }} />
  )
}
