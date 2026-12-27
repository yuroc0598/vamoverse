"use client"
import { useState } from 'react'
import { send } from '@/lib/client/actions'
import { getNotificationPreferences, updateNotificationPreferences } from '@/api/sdk.gen'
import { EpList } from '@/components/me-settings/ep-parts'
import { classifyWrite } from '@/lib/client/autosave-failure'
import { NOTIFICATIONS_COPY as C } from '@/lib/format'
import { cn } from '@/lib/utils'
import { AutosaveStatus, useAutosave } from '../../autosave'
import { SettingSwitch } from '../../setting-switch'

function TimeField({ id, label, logKey, initial, sibling, boundary, onSame, onFixed }: {
  id: string
  label: string
  logKey: string
  initial: string
  sibling: () => string
  boundary: string | null
  onSame: () => void
  onFixed: (next: string) => void
}) {
  const field = useAutosave<string>({
    initial,
    restoreOnReject: true,
    classify: classifyWrite,
    persist: async (next) => {
      await send(updateNotificationPreferences, { body: id === 'quiet-from' ? { quietFrom: next } : { quietTo: next } })
    },
    reconcile: async () => (await send(getNotificationPreferences, {}))[id === 'quiet-from' ? 'quietFrom' : 'quietTo'],
  })
  return (
    <li data-log={logKey} className="flex min-h-[56px] items-center gap-3 py-2">
      <label htmlFor={id} className="min-w-0 flex-1 text-[17px] text-emerald-pearl-text-on-white">{label}</label>
      <input id={id} type="time" value={field.view.value} disabled={!boundary} aria-busy={field.view.status === 'pending' || undefined}
        onChange={(e) => {
          const next = e.target.value
          if (!next) return
          if (next === sibling()) { onSame(); return }
          onFixed(next)
          field.edit(next)
          void field.commit()
        }}
        className={cn('h-11 rounded-xl border border-emerald-pearl-line bg-white px-3 text-base text-emerald-pearl-text-on-white')} />
      <AutosaveStatus view={field.view} pendingText={C.updating} savedText={C.updated} onCheck={() => void field.check()} />
    </li>
  )
}

export function QuietHoursForm({ boundary, quietHours, quietFrom, quietTo }: { boundary: string | null; quietHours: boolean; quietFrom: string; quietTo: string }) {
  const [same, setSame] = useState(quietFrom === quietTo)
  const [from, setFrom] = useState(quietFrom)
  const [to, setTo] = useState(quietTo)
  return (
    <>
      <div className="rounded-2xl bg-white px-4">
        <EpList split="full">
          <li>
            <SettingSwitch label={C.quiet} initial={quietHours} logKey="notifications.quietHours" boundary={boundary}
              pendingText={C.updating} savedText={C.updated}
              persist={(next) => send(updateNotificationPreferences, { body: { quietHours: next } }).then(() => undefined)}
              reconcile={async () => (await send(getNotificationPreferences, {})).quietHours} />
          </li>
          {quietHours && (
            <>
              <TimeField id="quiet-from" label={C.from} logKey="notifications.quietFrom" initial={quietFrom} sibling={() => to} boundary={boundary}
                onSame={() => setSame(true)} onFixed={(next) => { setSame(false); setFrom(next) }} />
              <TimeField id="quiet-to" label={C.to} logKey="notifications.quietTo" initial={quietTo} sibling={() => from} boundary={boundary}
                onSame={() => setSame(true)} onFixed={(next) => { setSame(false); setTo(next) }} />
            </>
          )}
        </EpList>
      </div>
      {same && quietHours ? <p role="alert" className="pt-1.5 text-[13px] text-emerald-pearl-alert-red">{C.sameTime}</p> : null}
      <p className="pt-1.5 text-[13px] text-emerald-pearl-readable">{quietHours ? C.quietNoteOn : C.quietNoteOff}</p>
    </>
  )
}
