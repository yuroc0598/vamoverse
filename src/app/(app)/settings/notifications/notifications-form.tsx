"use client"
import { useRouter } from 'next/navigation'
import { CheckboxField } from '@/components/ui/field'
import { call } from '@/lib/client/api'
import { classifyWrite } from '@/lib/client/autosave-failure'
import { ACCOUNT_COPY } from '@/lib/format'
import { AutosaveStatus, useAutosave } from '../autosave'

type Channel = 'notifyEmail' | 'notifySms' | 'notifyPush'

function NotificationToggle({ channel, label, checked, disabled, hint }: { channel: Channel; label: string; checked: boolean; disabled?: boolean; hint?: string }) {
  const router = useRouter()
  const field = useAutosave<boolean>({
    initial: checked,
    restoreOnReject: true,
    classify: classifyWrite,
    persist: async (next) => {
      await call('account.update', { [channel]: next })
      router.refresh()
    },
  })
  return (
    <div data-log={`notifications.${channel}`}>
      <CheckboxField label={label} hint={hint} checked={field.view.value} disabled={disabled} aria-busy={field.view.status === 'pending' || undefined}
        onChange={(e) => { field.edit(e.currentTarget.checked); void field.commit() }} />
      <AutosaveStatus view={field.view} />
    </div>
  )
}

export function NotificationsForm(props: { hasEmail: boolean; notifyEmail: boolean; notifySms: boolean; notifyPush: boolean; hasPhone: boolean }) {
  return (
    <fieldset className="space-y-2">
      <legend className="sr-only">{ACCOUNT_COPY.notificationsTitle}</legend>
      {props.hasEmail
        ? <NotificationToggle channel="notifyEmail" label="Email" checked={props.notifyEmail} />
        : <p className="text-sm text-muted-foreground">{ACCOUNT_COPY.addEmailForEmails}</p>}
      <NotificationToggle channel="notifySms" label="Text message" checked={props.notifySms} disabled={!props.hasPhone}
        hint={props.hasPhone ? undefined : 'Sign in with your phone number to get texts.'} />
      <NotificationToggle channel="notifyPush" label="Push notifications" checked={props.notifyPush} hint="On iPhones with the Vamoverse app, after you allow notifications." />
    </fieldset>
  )
}
