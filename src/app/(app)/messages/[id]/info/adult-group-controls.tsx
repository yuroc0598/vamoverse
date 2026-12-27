"use client"
import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Check } from 'lucide-react'
import { toast } from 'sonner'
import { Avatar } from '@/components/avatar'
import { EpSectionHeading } from '@/components/emerald/controls'
import { EP, epButton, epChip } from '@/components/emerald/styles'
import { Sheet } from '@/components/sheet'
import { adultGroupApi, type AdultGroupApi } from '@/lib/adult-group-api'
import { ADULT_GROUP_NAME_MAX, classifyAdultGroupError, type AdultGroupPerson } from '@/lib/adult-group'
import {
  addedMessage, adminScopeKey, adultCalls, ADULT_GROUP_DETAILS_COPY as D, performAdminWrite, toggled, renameCheck, type AdminKind, type AdminResult, type AdultScope,
} from '@/lib/adult-group-details'
import { choose } from '@/lib/client/choose'
import { ADULT_GROUP_COPY as A, THREAD_INFO_COPY as C } from '@/lib/format'
import { SingleFlight } from '@/lib/group-mode'
import { cn } from '@/lib/utils'


const row = cn('flex min-h-[53px] w-full items-center py-2 text-left text-[15px] font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-emerald-pearl-emerald-green disabled:text-emerald-pearl-readable', EP.text.title)
const primary = epButton({ surface: 'sheet', variant: 'primary' })
const secondary = epButton({ surface: 'sheet', variant: 'secondary' })

function useAdminWrite(scope: AdultScope) {
  const router = useRouter()
  const key = adminScopeKey(scope.threadId, scope.viewer, scope.boundary)
  const [pending, setPending] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const flight = useRef(new SingleFlight())
  const live = useRef({ threadId: key, boundary: null as string | null, epoch: 0, mounted: true })

  useEffect(() => {
    const current = live.current
    current.mounted = true
    return () => { current.mounted = false }
  }, [])

  useEffect(() => {
    const current = live.current
    current.threadId = key
    current.epoch += 1
    setNotice(null)
    setPending(false)
  }, [key])

  function run<T>(job: () => Promise<T>, onDone?: (value: T) => string | void, kind: AdminKind = 'other'): Promise<AdminResult<T> | null> {
    return performAdminWrite({
      flight: flight.current, scopeKey: key, live: () => live.current, job, kind,
      hooks: { setPending, setNotice, onDone: onDone ?? (() => undefined), notifyDone: (message) => { toast.success(message) }, reconcile: () => router.refresh() },
    })
  }

  const boundary = scope.boundary
  return { pending: pending || boundary === null, notice, run, router, boundary }
}

function Notice({ text }: { text: string | null }) {
  return text ? <p role="alert" className={cn('py-2 text-sm', EP.text.danger)}>{text}</p> : null
}

export function AdultRename({ scope, title, api = adultGroupApi }: { scope: AdultScope; title: string; api?: AdultGroupApi }) {
  const { pending, notice, run, boundary } = useAdminWrite(scope)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(title)
  const [problem, setProblem] = useState<string | null>(null)
  if (!editing) {
    return (
      <div>
        <button type="button" disabled={pending} className={secondary} data-log="chatInfo.rename"
          onClick={() => { setDraft(title); setProblem(null); setEditing(true) }}>{A.rename}</button>
        <Notice text={notice} />
      </div>
    )
  }
  async function save() {
    if (!boundary) return
    const valid = renameCheck(draft)
    if (!valid.ok) { setProblem(valid.message); return }
    setProblem(null)
    const result = await run(() => adultCalls.rename(api, scope, valid.name), () => { setEditing(false); return D.renamed })
    void result
  }
  return (
    <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); void save() }}>
      <label className={cn('block text-sm font-semibold', EP.text.title)} htmlFor="adult-group-rename">{A.groupName}</label>
      <input id="adult-group-rename" value={draft} maxLength={ADULT_GROUP_NAME_MAX + 20} disabled={pending} onChange={(e) => { setDraft(e.target.value); setProblem(null) }}
        className={EP.inputSheet} aria-invalid={problem ? true : undefined} />
      {problem && <p role="alert" className={cn('text-sm', EP.text.danger)}>{problem}</p>}
      <Notice text={notice} />
      <div className="flex gap-2">
        <button type="submit" disabled={pending} className={primary} data-log="chatInfo.renameSave">{A.rename}</button>
        <button type="button" disabled={pending} className={secondary} data-log="chatInfo.renameCancel"
          onClick={() => { setEditing(false); setProblem(null) }}>{A.cancel}</button>
      </div>
    </form>
  )
}

export function AdultPosting({ scope, mode, api = adultGroupApi }: { scope: AdultScope; mode: 'chat' | 'announcement'; api?: AdultGroupApi }) {
  const { pending, notice, run, boundary } = useAdminWrite(scope)
  const choices = [{ value: 'chat', label: A.everyone }, { value: 'announcement', label: A.onlyMe }] as const
  return (
    <div className="py-3" role="radiogroup" aria-label={A.posting}>
      <p className={cn('mb-2 text-[15px] font-semibold', EP.text.title)}>{A.posting}</p>
      <div className="flex gap-2">
        {choices.map((c) => (
          <button key={c.value} type="button" role="radio" aria-checked={mode === c.value} disabled={pending} data-log={`chatInfo.mode.${c.value}`}
            onClick={() => { if (boundary && mode !== c.value) void run(() => adultCalls.setMode(api, scope, c.value), () => D.saved) }}
            className={cn(epChip({ surface: 'sheet', selected: mode === c.value }), 'min-h-11 flex-1 gap-2 disabled:text-emerald-pearl-readable')}>
            {mode === c.value && <Check className="h-4 w-4" aria-hidden />}{c.label}
          </button>
        ))}
      </div>
      <Notice text={notice} />
    </div>
  )
}

export function AdultMembersAdmin({ scope, members, api = adultGroupApi }: { scope: AdultScope; members: { ref: string; label: string }[]; api?: AdultGroupApi }) {
  const { pending, notice, run, boundary } = useAdminWrite(scope)
  if (!members.length) return null
  return (
    <section aria-label={D.members}>
      <EpSectionHeading>{D.members}</EpSectionHeading>
      <ul>
        {members.map((m) => (
          <li key={m.ref} className={cn(EP.row, 'flex min-h-[53px] items-center justify-between gap-3 py-1')}>
            <span className={cn('min-w-0 break-words text-[15px]', EP.text.title)}>{m.label}</span>
            <button type="button" disabled={pending} data-log="chatInfo.removeMember" className={cn(epButton({ surface: 'sheet', variant: 'destructive' }), 'shrink-0')}
              onClick={async () => {
                if (!boundary) return
                const yes = await choose(D.removeConfirm.replace('{name}', m.label), { yes: A.removeMember, no: A.cancel }, ['yes', 'no'], undefined, { tones: { yes: 'danger' } })
                if (yes === 'yes') await run(() => adultCalls.remove(api, scope, m.ref), () => D.removed)
              }}>{A.removeMember}</button>
          </li>
        ))}
      </ul>
      <Notice text={notice} />
    </section>
  )
}

type PeopleState = { status: 'idle' } | { status: 'loading' } | { status: 'failed' } | { status: 'unavailable' } | { status: 'ready'; people: AdultGroupPerson[] }

export function AdultAddPeople({ scope, api = adultGroupApi }: { scope: AdultScope; api?: AdultGroupApi }) {
  const { pending, notice, run, boundary } = useAdminWrite(scope)
  const [open, setOpen] = useState(false)
  const [people, setPeople] = useState<PeopleState>({ status: 'idle' })
  const [selected, setSelected] = useState<string[]>([])
  const [problem, setProblem] = useState<string | null>(null)

  async function load() {
    if (!boundary) return
    setPeople({ status: 'loading' })
    try {
      setPeople({ status: 'ready', people: (await adultCalls.people(api, scope)).people })
    } catch (error) {
      setPeople({ status: classifyAdultGroupError(error) === 'unavailable' ? 'unavailable' : 'failed' })
    }
  }
  function show() { setSelected([]); setProblem(null); setOpen(true); void load() }
  function close() { setOpen(false); setSelected([]); setProblem(null) }
  async function submit() {
    if (!boundary) return
    if (!selected.length) { setProblem(D.selectSome); return }
    setProblem(null)
    const result = await run(() => adultCalls.add(api, scope, selected), (value) => { close(); return addedMessage((value as { memberCount?: unknown }).memberCount) }, 'add')
    if (result && !result.ok && result.outcome === 'selection_gone') { setSelected([]); void load() }
  }
  return (
    <div>
      <button type="button" className={row} disabled={pending} data-log="chatInfo.addMembers" onClick={show}>{A.addPeople}</button>
      <Notice text={open ? null : notice} />
      <Sheet title={A.addPeople} open={open} onClose={close}>
        <div className="space-y-3">
          {people.status === 'loading' && <p role="status" className={cn('text-sm', EP.text.secondary)}>…</p>}
          {people.status === 'unavailable' && <p role="alert" className={cn('text-sm', EP.text.danger)}>{A.addUnavailable}</p>}
          {people.status === 'failed' && (
            <div className="space-y-2">
              <p role="alert" className={cn('text-sm', EP.text.danger)}>{D.peopleFailed}</p>
              <button type="button" className={epButton({ surface: 'sheet', variant: 'outline' })} onClick={() => void load()}>{A.retry}</button>
            </div>
          )}
          {people.status === 'ready' && !people.people.length && <p className={cn('text-sm', EP.text.secondary)}>{A.noConnections}</p>}
          {people.status === 'ready' && people.people.length > 0 && (
            <>
              <p className={cn('text-sm', EP.text.secondary)} aria-live="polite">{A.selected.replace('{n}', String(selected.length))}</p>
              <ul className="max-h-[50vh] overflow-y-auto">
                {people.people.map((p) => {
                  const on = selected.includes(p.userId)
                  return (
                    <li key={p.userId} className={EP.row}>
                      <button type="button" aria-pressed={on} disabled={pending} data-log="chatInfo.pickPerson" onClick={() => { setSelected((s) => toggled(s, p.userId)); setProblem(null) }}
                        className="flex min-h-12 w-full items-center gap-3 py-1 text-left focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-emerald-pearl-emerald-green disabled:text-emerald-pearl-readable">
                        <Avatar name={p.name} photoUrl={p.photoUrl} size={40} />
                        <span className="min-w-0 flex-1"><span className={cn('block break-words text-sm font-semibold', EP.text.title)}>{p.name}</span>{p.username && <span className={cn('block break-words text-xs', EP.text.secondary)}>@{p.username}</span>}</span>
                        <span aria-hidden className={cn('flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 border-emerald-pearl-secondary-text-on-white', on && 'border-emerald-pearl-emerald-green bg-emerald-pearl-emerald-green text-white')}>{on && <Check className="h-4 w-4" />}</span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            </>
          )}
          {problem && <p role="alert" className={cn('text-sm', EP.text.danger)}>{problem}</p>}
          <Notice text={open ? notice : null} />
          <div className="flex gap-2">
            <button type="button" disabled={pending || people.status !== 'ready' || !people.people.length} className={cn(primary, 'flex-1')} data-log="chatInfo.addConfirm"
              onClick={() => void submit()}>{A.addPeople}</button>
            <button type="button" disabled={pending} className={cn(secondary, 'flex-1')} data-log="chatInfo.addCancel" onClick={close}>{A.cancel}</button>
          </div>
        </div>
      </Sheet>
    </div>
  )
}

export function AdultLeave({ scope, api = adultGroupApi }: { scope: AdultScope; api?: AdultGroupApi }) {
  const { pending, notice, run, router, boundary } = useAdminWrite(scope)
  return (
    <div>
      <button type="button" className={cn(epButton({ surface: 'sheet', variant: 'destructive' }), 'w-full')} disabled={pending} data-log="chatInfo.leave"
        onClick={async () => {
          if (!boundary) return
          const yes = await choose(A.leaveConfirm, { yes: A.leaveGroup, no: A.leaveCancel }, ['yes', 'no'])
          if (yes !== 'yes') return
          const result = await run(() => adultCalls.leave(api, scope), () => C.left)
          if (result?.ok) router.push('/messages')
        }}>{A.leaveGroup}</button>
      <Notice text={notice} />
    </div>
  )
}
