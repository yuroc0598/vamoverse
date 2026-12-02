"use client"
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { TextAreaField } from '@/components/ui/field'
import { useCommand } from '@/lib/client/api'
import { PERSON_COPY as C } from '@/lib/format'

export function NotesForm({ playerId, notes }: { playerId: string; notes: string }) {
  const save = useCommand('clients.update', { success: C.notesSaved })
  const [value, setValue] = useState(notes)
  const [saved, setSaved] = useState(notes)
  return (
    <form className="space-y-3" onSubmit={async (e) => {
      e.preventDefault()
      if (await save.run({ playerId, notes: value || null })) setSaved(value)
    }}>
      <TextAreaField label={C.notes} hint={C.notesHint} rows={3} value={value} onChange={(e) => setValue(e.target.value)} />
      <Button size="sm" disabled={save.pending || value === saved} data-log="person.saveNotes">{C.save}</Button>
    </form>
  )
}
