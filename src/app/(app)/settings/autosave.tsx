"use client"
import { useEffect, useState, useSyncExternalStore } from 'react'
import { createAutosave, type Autosave, type AutosaveOptions, type AutosaveView } from '@/lib/autosave'
import { PROFILE_FIELD_COPY } from '@/lib/profile-fields'

export function useAutosave<T>(options: AutosaveOptions<T>): { view: AutosaveView<T>; edit: Autosave<T>['edit']; commit: Autosave<T>['commit']; check: Autosave<T>['check'] } {
  const [controller] = useState(() => createAutosave(options))
  const view = useSyncExternalStore(controller.subscribe, controller.view, controller.view)
  useEffect(() => { controller.rebase(options.initial) }, [controller, options.initial])
  return { view, edit: controller.edit, commit: controller.commit, check: controller.check }
}

export function AutosaveStatus({ view, id, onCheck, pendingText = 'Saving…', savedText = 'Saved' }: { view: AutosaveView<unknown>; id?: string; onCheck?: () => void; pendingText?: string; savedText?: string }) {
  if (view.status === 'unconfirmed') {
    return (
      <div id={id} className="flex items-center gap-2">
        <p className="text-sm text-red-700" role="alert">{view.message}</p>
        {onCheck && <button type="button" className="min-h-11 px-2 text-sm font-medium text-court-500 underline" onClick={onCheck} data-log="autosave.check">{PROFILE_FIELD_COPY.checkAgain}</button>}
      </div>
    )
  }
  if (view.status === 'error') return <p id={id} className="text-sm text-red-700" role="alert">{view.message}</p>
  return <p id={id} className="min-h-4 text-xs text-muted-foreground" role="status">{view.status === 'pending' ? pendingText : view.status === 'saved' ? savedText : ''}</p>
}
