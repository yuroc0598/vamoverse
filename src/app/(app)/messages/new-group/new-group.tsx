"use client"
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { useRouter } from 'next/navigation'
import { bindAdultGroupApi, type BoundGroupApi } from '@/lib/adult-group-api'
import { createNewGroupSession, initialNewGroupState, type NewGroupSession } from '@/lib/new-group-session'
import { NewGroupView, type NewGroupActions } from '@/components/chat/new-group-view'

const newId = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `g${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`)

export function NewGroup({ viewer, boundary, api }: { viewer: string; boundary: string | null; api?: BoundGroupApi }) {
  const bound = useMemo(() => api ?? bindAdultGroupApi(boundary), [api, boundary])
  return <NewGroupWorkspace key={`${viewer}:${boundary ?? ''}`} api={bound} />
}

function NewGroupWorkspace({ api }: { api: BoundGroupApi }) {
  const router = useRouter()
  const [session, setSession] = useState<NewGroupSession | null>(null)
  const initial = useMemo(() => initialNewGroupState(''), [])
  useEffect(() => {
    const next = createNewGroupSession({
      api, mintId: newId,
      open: (threadId) => router.push(`/messages/${encodeURIComponent(threadId)}`),
      leave: () => router.push('/messages'),
    })
    setSession(next)
    next.start()
    return () => next.dispose()
  }, [api, router])
  const state = useSyncExternalStore(session ? session.subscribe : noopSubscribe, () => (session ? session.getState() : initial), () => initial)
  const actions: NewGroupActions = useMemo(() => ({
    toggle: (id) => session?.toggle(id), next: () => session?.next(), back: () => session?.back(), setName: (t) => session?.setName(t),
    create: () => session?.create(), retry: () => session?.retry(), discard: () => session?.discard(), cancel: () => session?.cancel(), retryPeople: () => session?.retryPeople(),
  }), [session])
  return <NewGroupView state={state} actions={actions} />
}

const noopSubscribe = () => () => {}
