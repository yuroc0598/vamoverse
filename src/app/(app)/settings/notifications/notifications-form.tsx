"use client"
import { useRouter } from 'next/navigation'
import { CheckboxField } from '@/components/ui/field'
import { send } from '@/lib/client/actions'
import { getAccount, updateAccount } from '@/api/sdk.gen'
import { classifyWrite } from '@/lib/client/autosave-failure'
import { ACCOUNT_COPY } from '@/lib/format'
import { AutosaveStatus, useAutosave } from '../autosave'

type Channel = 'notifyEmail' | 'notifySms' | 'notifyPush'

function NotificationToggle({ channel, label, checked, disabled, hint, boundary }: { channel: Channel; label: string; checked: boolean; disabled?: boolean; hint?: string; boundary: string | null }) {
  const router = useRouter()
  const field = useAutosave<boolean>({
    initial: checked,
    restoreOnReject: true,
    classify: classifyWrite,
    persist: async (next) => {
      await send(updateAccount, { body: channel === 'notifyEmail' ? { notifyEmail: next } : channel === 'notifySms' ? { notifySms: next } : { notifyPush: next }, headers: { 'X-Page-Session': boundary } })
      router.refresh()
    },
    reconcile: async () => Boolean((await send(getAccount, { headers: { 'X-Page-Session': boundary } }))[channel]),
  })
  return (
    <div data-log={`notifications.${channel}`}>
      <CheckboxField label={label} hint={hint} checked={field.view.value} disabled={disabled || !boundary} aria-busy={field.view.status === 'pending' || undefined}
        onChange={(e) => { field.edit(e.currentTarget.checked); void field.commit() }} />
      <AutosaveStatus view={field.view} onCheck={() => void field.check()} />
    </div>
  )
}

export function NotificationsForm(props: { boundary: string | null; hasEmail: boolean; notifyEmail: boolean; notifySms: boolean; notifyPush: boolean; hasPhone: boolean }) {
  return (
    <fieldset className="space-y-2">
      <legend className="sr-only">{ACCOUNT_COPY.notificationsTitle}</legend>
      {props.hasEmail
        ? <NotificationToggle key={`email:${props.boundary ?? ''}`} boundary={props.boundary} channel="notifyEmail" label="Email" checked={props.notifyEmail} />
        : <p className="text-sm text-muted-foreground">{ACCOUNT_COPY.addEmailForEmails}</p>}
      <NotificationToggle key={`sms:${props.boundary ?? ''}`} boundary={props.boundary} channel="notifySms" label="Text message" checked={props.notifySms} disabled={!props.hasPhone}
        hint={props.hasPhone ? undefined : 'Sign in with your phone number to get texts.'} />
      <NotificationToggle key={`push:${props.boundary ?? ''}`} boundary={props.boundary} channel="notifyPush" label="Push notifications" checked={props.notifyPush} hint="On iPhones with the Vamoverse app, after you allow notifications." />
    </fieldset>
  )
}
