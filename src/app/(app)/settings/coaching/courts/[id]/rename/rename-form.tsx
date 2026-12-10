"use client"
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { TextField } from '@/components/ui/field'
import { useCommand } from '@/lib/client/api'
import type { Court } from '@/server/modules/providers/courts'

export function RenameCourtForm({ court }: { court: Court }) {
  const router = useRouter()
  const save = useCommand('courts.save', { success: 'Court renamed.' })
  const [name, setName] = useState(court.name)
  return (
    <form className="space-y-4" onSubmit={async (e) => {
      e.preventDefault()
      const trimmed = name.trim()
      if (!trimmed) return
      if (await save.run({ id: court.id, name: trimmed, address: court.address, notes: court.notes, bookingUrl: court.bookingUrl, bookingNote: court.bookingNote })) {
        router.push('/settings/coaching/courts')
        router.refresh()
      }
    }}>
      <TextField label="Court name" required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
      <div className="flex gap-2">
        <Button disabled={save.pending || !name.trim()}>{save.pending ? 'Saving…' : 'Rename'}</Button>
        <Button type="button" variant="outline" onClick={() => router.back()}>Cancel</Button>
      </div>
    </form>
  )
}
