"use client"
import { send } from '@/lib/client/actions'
import { getNotificationPreferences, updateNotificationPreferences } from '@/api/sdk.gen'
import { NOTIFICATIONS_COPY as C } from '@/lib/format'
import { SettingSwitch } from '../../setting-switch'

export function RemindersForm({ boundary, reminder24h, reminder2h }: { boundary: string | null; reminder24h: boolean; reminder2h: boolean }) {
  return (
    <>
      <li>
        <SettingSwitch label={C.dayBefore} initial={reminder24h} logKey="notifications.reminder24h" boundary={boundary}
          pendingText={C.updating} savedText={C.updated}
          persist={(next) => send(updateNotificationPreferences, { body: { reminder24h: next } }).then(() => undefined)}
          reconcile={async () => (await send(getNotificationPreferences, {})).reminder24h} />
      </li>
      <li>
        <SettingSwitch label={C.twoHours} initial={reminder2h} logKey="notifications.reminder2h" boundary={boundary}
          pendingText={C.updating} savedText={C.updated}
          persist={(next) => send(updateNotificationPreferences, { body: { reminder2h: next } }).then(() => undefined)}
          reconcile={async () => (await send(getNotificationPreferences, {})).reminder2h} />
      </li>
    </>
  )
}
