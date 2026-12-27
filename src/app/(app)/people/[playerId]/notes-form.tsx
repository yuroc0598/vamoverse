"use client"
import { useId, useState } from 'react'
import { useAction } from '@/lib/client/actions'
import { updateClient } from '@/api/sdk.gen'
import { PERSON_COPY as C } from '@/lib/format'

export function NotesForm({ playerId, notes }: { playerId: string; notes: string }) {
  const save = useAction(updateClient, { success: C.notesSaved })
  const [value, setValue] = useState(notes)
  const [saved, setSaved] = useState(notes)
  const id = useId()
  const hintId = `${id}-hint`
  return (
    <div onBlur={async () => {
      if (value !== saved && !save.pending && await save.run({ path: { playerId }, body: { note: value || null } })) setSaved(value)
    }}>
      <p id={hintId} className="pb-2 text-[13px] text-[#646B6F]">{C.notesHint}</p>
      <textarea id={id} aria-describedby={hintId} aria-label={C.notes} rows={3} value={value} onChange={(e) => setValue(e.target.value)}
        className="flex min-h-24 w-full rounded-xl border border-input bg-white px-4 py-2 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-clay-500 disabled:opacity-50 sm:text-sm" />
    </div>
  )
}
