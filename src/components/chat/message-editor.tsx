"use client"
import { useState } from 'react'
import { EP } from '@/components/emerald/styles'
import { cn } from '@/lib/utils'

export function MessageEditor({ initial, against, onSave, onCancel }: {
  initial: string
  against?: string
  onSave: (text: string) => void
  onCancel: () => void
}) {
  const [text, setText] = useState(initial)
  const [emptyNote, setEmptyNote] = useState(false)

  function save() {
    if (!text.trim()) {
      setEmptyNote(true)
      return
    }
    if (text === (against ?? initial)) {
      onCancel()
      return
    }
    onSave(text)
  }

  return (
    <div className="w-full">
      <label htmlFor="message-edit" className="sr-only">Edit message</label>
      <div className="relative rounded-[18px] border border-emerald-pearl-jade-mint bg-emerald-pearl-pure-white px-3 pb-12 pt-2 focus-within:outline focus-within:outline-2 focus-within:outline-emerald-pearl-emerald-green">
        <textarea id="message-edit" rows={2} value={text} onChange={(e) => { setText(e.currentTarget.value); setEmptyNote(false) }}
          className="min-h-11 w-full resize-none bg-transparent text-[15px] text-emerald-pearl-text-on-white focus-visible:outline-none" />
        <div className="absolute bottom-2 right-2 flex gap-2">
          <button type="button" onClick={onCancel} data-log="chat.edit.cancel"
            className="flex min-h-8 items-center justify-center rounded-lg border border-emerald-pearl-jade-mint px-3 text-xs font-semibold text-emerald-pearl-text-on-white">Cancel</button>
          <button type="button" onClick={save} data-log="chat.edit.save"
            className="flex min-h-8 items-center justify-center rounded-lg bg-emerald-pearl-emerald-green px-3 text-xs font-semibold text-white">Save</button>
        </div>
      </div>
      {emptyNote && <p role="alert" className={cn('mt-1 text-sm', EP.text.danger)}>Write something, or delete the message.</p>}
    </div>
  )
}
