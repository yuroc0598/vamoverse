"use client"
import { useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { EpButton } from '@/components/emerald/controls'
import { newId } from '@/lib/client/activity'
import { sendRequest } from '@/lib/client/actions'
import { CONFIRM_COPY } from '@/lib/format'
import type { Action, ActionRequest, TodoItem } from '@/api/types.gen'

const DESTRUCTIVE = new Set(['decline', 'cant'])

export interface ActionDeps {
  push: (path: string) => void
  invoke: (request: ActionRequest) => Promise<unknown>
  success: (text: string) => void
  failure: (text: string) => void
}

export async function performTodoAction(action: Action, deps: ActionDeps): Promise<'navigated' | 'done' | 'failed' | 'skipped'> {
  if (action.path) {
    deps.push(action.path)
    return 'navigated'
  }
  if (!action.request) return 'skipped'
  try {
    const result = await deps.invoke(action.request) as { message?: unknown } | null
    deps.success(result && typeof result.message === 'string' ? result.message : CONFIRM_COPY.done)
    return 'done'
  } catch (failure) {
    deps.failure(failure instanceof Error ? failure.message : 'Something went wrong.')
    return 'failed'
  }
}

export function TodoActions({ item, onDone }: { item: TodoItem; onDone?: () => void }) {
  const router = useRouter()
  const inFlight = useRef(false)
  const wish = useRef<{ key: string; id: string } | null>(null)
  const [asking, setAsking] = useState<Action | null>(null)
  const [pending, setPending] = useState(false)

  async function run(action: Action) {
    if (inFlight.current) return
    inFlight.current = true
    setPending(true)
    if (wish.current?.key !== action.key) wish.current = { key: action.key, id: newId() }
    const { id } = wish.current
    try {
      const outcome = await performTodoAction(action, {
        push: (path) => router.push(path), invoke: (request) => sendRequest(request, id), success: (text) => toast.success(text), failure: (text) => toast.error(text),
      })
      if (outcome === 'done') {
        setAsking(null)
        onDone?.()
        router.refresh()
      }
    } finally {
      inFlight.current = false
      setPending(false)
    }
  }

  if (item.actions.length === 0) return null
  if (asking?.confirm) {
    return (
      <div role="alertdialog" aria-label={asking.confirm.text} className="mt-2 space-y-2 rounded-[10px] bg-emerald-pearl-pearl-white p-3 text-[14px]">
        <p>{asking.confirm.text}</p>
        <div className="flex flex-wrap gap-2">
          <EpButton surface="sheet" variant="secondary" aria-disabled={pending || undefined} data-todo-cancel onClick={() => { if (!pending) setAsking(null) }}>{CONFIRM_COPY.back}</EpButton>
          <EpButton surface="sheet" variant={DESTRUCTIVE.has(asking.key) ? 'destructive' : 'primary'} aria-disabled={pending || undefined} onClick={() => run(asking)}>{asking.confirm.confirmLabel}</EpButton>
        </div>
      </div>
    )
  }
  return (
    <div className="mt-2 flex flex-wrap justify-center gap-2" data-todo-actions>
      {item.actions.map((a, i) => (
        <EpButton key={a.key} surface="sheet" variant={i === 0 ? 'primary' : DESTRUCTIVE.has(a.key) ? 'destructive' : 'secondary'} aria-disabled={pending || undefined}
          data-todo-action={a.key} onClick={() => (a.confirm ? setAsking(a) : run(a))}>{a.label}</EpButton>
      ))}
    </div>
  )
}
