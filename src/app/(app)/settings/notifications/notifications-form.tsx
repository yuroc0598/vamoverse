"use client"
import { send } from '@/lib/client/actions'
import { getAccount, getNotificationPreferences, updateAccount, updateNotificationPreferences } from '@/api/sdk.gen'
import { ACCOUNT_COPY, NOTIFICATIONS_COPY as C } from '@/lib/format'
import { SettingSwitch } from '../setting-switch'

type Channel = 'notifyEmail' | 'notifySms' | 'notifyPush'
type Activity = 'messages' | 'groupUpdates' | 'bookings' | 'payments' | 'invites'

const ACTIVITY: { key: Activity; label: string }[] = [
  { key: 'messages', label: C.messages },
  { key: 'groupUpdates', label: C.groups },
  { key: 'bookings', label: C.bookings },
  { key: 'payments', label: C.payments },
  { key: 'invites', label: C.invites },
]

export function DeliverySwitches(props: {
  boundary: string | null
  hasEmail: boolean
  notifyEmail: boolean
  notifySms: boolean
  notifyPush: boolean
  hasPhone: boolean
}) {
  const headers = { 'X-Page-Session': props.boundary }
  const channel = (key: Channel, next: boolean) => send(updateAccount, { body: { [key]: next }, headers }).then(() => undefined)
  const readChannel = async (key: Channel): Promise<boolean> => Boolean((await send(getAccount, { headers }))[key])
  return (
    <>
      {props.hasEmail ? (
        <li>
          <SettingSwitch label={C.email} initial={props.notifyEmail} logKey="notifications.notifyEmail" boundary={props.boundary}
            persist={(next) => channel('notifyEmail', next)} reconcile={() => readChannel('notifyEmail')} />
        </li>
      ) : (
        <li><p className="py-2 text-[15px] text-emerald-pearl-readable">{ACCOUNT_COPY.addEmailForEmails}</p></li>
      )}
      <li>
        <SettingSwitch label={C.sms} hint={props.hasPhone ? null : C.smsHint} initial={props.notifySms} logKey="notifications.notifySms" boundary={props.boundary} disabled={!props.hasPhone}
          persist={(next) => channel('notifySms', next)} reconcile={() => readChannel('notifySms')} />
      </li>
      <li>
        <SettingSwitch label={C.push} hint={C.pushHint} initial={props.notifyPush} logKey="notifications.notifyPush" boundary={props.boundary}
          persist={(next) => channel('notifyPush', next)} reconcile={() => readChannel('notifyPush')} />
      </li>
    </>
  )
}

export function ActivitySwitches({ boundary, activity }: { boundary: string | null; activity: Record<Activity, boolean> }) {
  return (
    <>
      {ACTIVITY.map(({ key, label }) => (
        <li key={key}>
          <SettingSwitch label={label} initial={activity[key]} logKey={`notifications.${key}`} boundary={boundary}
            persist={(next) => send(updateNotificationPreferences, { body: { [key]: next } }).then(() => undefined)}
            reconcile={async () => (await send(getNotificationPreferences, {}))[key]} />
        </li>
      ))}
    </>
  )
}
