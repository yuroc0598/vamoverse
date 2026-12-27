import { ChevronLeft } from 'lucide-react'
import { Avatar } from '@/components/avatar'
import { ADULT_GROUP_COPY as C } from '@/lib/format'
import { ADULT_GROUP_NAME_MAX, ADULT_GROUP_SELECTION_MAX, type AdultGroupPerson } from '@/lib/adult-group'
import type { NewGroupState } from '@/lib/new-group-session'

export interface NewGroupActions {
  toggle(userId: string): void
  next(): void
  back(): void
  setName(text: string): void
  create(): void
  retry(): void
  discard(): void
  cancel(): void
  retryPeople(): void
}

const BACK = 'flex min-h-11 w-fit items-center gap-0.5 pr-3 text-sm font-medium text-clay-600 hover:underline disabled:opacity-50'
const BUTTON = 'min-h-11 rounded-xl px-4 text-sm font-semibold disabled:opacity-50'
const PRIMARY = `${BUTTON} bg-clay-500 text-white`
const SECONDARY = `${BUTTON} border border-clay-500 bg-white text-clay-500`

function Person({ person }: { person: AdultGroupPerson }) {
  return (
    <>
      <Avatar name={person.name} photoUrl={person.photoUrl ?? undefined} size={40} />
      <span className="min-w-0">
        <span className="block truncate text-sm font-medium">{person.name}</span>
        {person.username && <span className="block text-xs text-muted-foreground">@{person.username}</span>}
      </span>
    </>
  )
}

function Notices({ state }: { state: NewGroupState }) {
  return (
    <div aria-live="polite">
      {state.notice === 'selection_gone' && <p role="alert" data-testid="new-group-notice" className="px-1 py-2 text-sm text-red-700">{C.selectionGone}</p>}
      {state.notice === 'name_missing' && <p role="alert" data-testid="new-group-name-missing" className="px-1 py-2 text-sm text-red-700">{C.nameMissing}</p>}
      {state.phase === 'refused' && <p role="alert" data-testid="new-group-refused" className="px-1 py-2 text-sm text-red-700">{C.refused}</p>}
      {state.phase === 'unavailable' && <p role="alert" data-testid="new-group-unavailable" className="px-1 py-2 text-sm text-red-700">{C.unavailable}</p>}
      {state.phase === 'uncertain' && <p role="alert" data-testid="new-group-uncertain" className="px-1 py-2 text-sm text-amber-800">{C.uncertain}</p>}
    </div>
  )
}

function Picker({ state, actions }: { state: NewGroupState; actions: NewGroupActions }) {
  const { people, selected } = state
  const busy = state.phase === 'sending' || state.locked
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h1 className="px-1 text-2xl font-bold">{C.myConnections}</h1>
        <button type="button" onClick={actions.cancel} disabled={busy} data-log="newGroup.cancel" className={BACK}>{C.cancel}</button>
      </div>
      <Notices state={state} />
      {people.status === 'loading' && <p role="status" className="px-1 py-2 text-sm text-muted-foreground">{C.loading}</p>}
      {people.status === 'failed' && (
        <div role="alert" className="space-y-2 px-1 py-2">
          <p className="text-sm">{people.unavailable ? C.unavailable : C.loadFailed}</p>
          {!people.unavailable && <button type="button" onClick={actions.retryPeople} className={SECONDARY}>{C.tryAgain}</button>}
        </div>
      )}
      {people.status === 'ready' && (people.people.length === 0 ? (
        <p className="px-1 py-2 text-sm text-muted-foreground">{C.noConnections}</p>
      ) : (
        <ul className="divide-y overflow-hidden rounded-2xl border bg-white" aria-label={C.myConnections}>
          {people.people.map((person) => {
            const on = selected.includes(person.userId)
            const full = !on && selected.length >= ADULT_GROUP_SELECTION_MAX
            return (
              <li key={person.userId}>
                <button type="button" role="checkbox" aria-checked={on} disabled={busy || full} onClick={() => actions.toggle(person.userId)} data-log="newGroup.toggle"
                  className="flex min-h-14 w-full items-center gap-3 px-4 py-2 text-left hover:bg-gray-50 disabled:opacity-60">
                  <Person person={person} />
                  <span aria-hidden className={`ml-auto flex h-6 w-6 shrink-0 items-center justify-center rounded-full border ${on ? 'border-clay-500 bg-clay-500 text-white' : 'border-gray-300'}`}>{on ? '✓' : ''}</span>
                </button>
              </li>
            )
          })}
        </ul>
      ))}
      <div className="flex items-center justify-between gap-3">
        <p aria-live="polite" data-testid="new-group-count" className="px-1 text-sm text-muted-foreground">{C.selected.replace('{n}', String(selected.length))}</p>
        <button type="button" onClick={actions.next} disabled={selected.length === 0 || busy} data-log="newGroup.continue" className={PRIMARY}>{C.continue}</button>
      </div>
    </div>
  )
}

function Naming({ state, actions }: { state: NewGroupState; actions: NewGroupActions }) {
  const people = state.people.status === 'ready' ? state.people.people.filter((p) => state.selected.includes(p.userId)) : []
  const sending = state.phase === 'sending'
  const locked = state.locked
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <button type="button" onClick={actions.back} disabled={sending || locked} data-log="newGroup.back" className={BACK}><ChevronLeft className="h-4 w-4" aria-hidden /> {C.back}</button>
        <button type="button" onClick={actions.cancel} disabled={sending || locked} data-log="newGroup.cancel" className={BACK}>{C.cancel}</button>
      </div>
      <h1 className="px-1 text-2xl font-bold">{C.nameTitle}</h1>
      <ul className="flex flex-wrap gap-2" aria-label={C.myConnections}>
        {people.map((person) => (
          <li key={person.userId} className="flex items-center gap-2 rounded-full border bg-white py-1 pl-1 pr-3"><Person person={person} /></li>
        ))}
      </ul>
      <Notices state={state} />
      <form onSubmit={(e) => { e.preventDefault(); actions.create() }} className="space-y-3">
        <label htmlFor="new-group-name" className="block px-1 text-sm font-medium">{C.groupName}</label>
        <input id="new-group-name" type="text" value={state.name} maxLength={ADULT_GROUP_NAME_MAX} readOnly={sending || locked} autoComplete="off" aria-required="true"
          onChange={(e) => actions.setName(e.target.value)} className="h-11 w-full rounded-xl border px-4 text-base sm:text-sm" />
        {locked ? (
          <div className="flex flex-wrap gap-2">
            {state.retryable && <button type="button" onClick={actions.retry} disabled={sending} data-log="newGroup.retry" className={PRIMARY}>{C.retry}</button>}
            <button type="button" onClick={actions.discard} disabled={sending} data-log="newGroup.discard" className={SECONDARY}>{C.discard}</button>
          </div>
        ) : (
          <button type="submit" disabled={sending || state.phase === 'unavailable'} data-log="newGroup.create" className={PRIMARY}>{sending ? C.creating : C.create}</button>
        )}
      </form>
    </div>
  )
}

export function NewGroupView({ state, actions }: { state: NewGroupState; actions: NewGroupActions }) {
  return <div className="mx-auto max-w-2xl space-y-4">{state.step === 'pick' ? <Picker state={state} actions={actions} /> : <Naming state={state} actions={actions} />}</div>
}
