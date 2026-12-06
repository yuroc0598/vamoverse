"use client"
import { useEffect, useState, useSyncExternalStore } from 'react'
import { createAutosave, type Autosave, type AutosaveOptions, type AutosaveView } from '@/lib/autosave'

export function useAutosave<T>(options: AutosaveOptions<T>): { view: AutosaveView<T>; edit: Autosave<T>['edit']; commit: Autosave<T>['commit'] } {
  const [controller] = useState(() => createAutosave(options))
  const view = useSyncExternalStore(controller.subscribe, controller.view, controller.view)
  useEffect(() => { controller.rebase(options.initial) }, [controller, options.initial])
  return { view, edit: controller.edit, commit: controller.commit }
}

export function AutosaveStatus({ view, id }: { view: AutosaveView<unknown>; id?: string }) {
  if (view.status === 'error') return <p id={id} className="text-sm text-red-700" role="alert">{view.message}</p>
  return <p id={id} className="min-h-4 text-xs text-muted-foreground" role="status">{view.status === 'pending' ? 'Saving…' : view.status === 'saved' ? 'Saved' : ''}</p>
}
