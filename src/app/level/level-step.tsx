"use client"
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { useAction } from '@/lib/client/actions'
import { setMyLevel } from '@/api/sdk.gen'
import { LEVEL_GATE_COPY } from '@/lib/format'
import { LevelFields, emptyLevel, levelPayload } from '@/components/level-fields'

export function LevelStep({ next, canSkip }: { next: string; canSkip: boolean }) {
  const router = useRouter()
  const save = useAction(setMyLevel)
  const [level, setLevel] = useState(emptyLevel())
  const done = () => { router.replace(next); router.refresh() }
  return (
    <form className="space-y-4" onSubmit={async (e) => {
      e.preventDefault()
      if (await save.run({ body: { playsTennis: true, level: levelPayload(level) } })) done()
    }}>
      <LevelFields value={level} onChange={setLevel} junior={false} />
      <Button className="w-full" disabled={save.pending}>{LEVEL_GATE_COPY.save}</Button>
      {canSkip && (
        <button type="button" className="w-full text-center text-sm text-court-500 underline" disabled={save.pending}
          onClick={async () => { if (await save.run({ body: { playsTennis: false } })) done() }}>{LEVEL_GATE_COPY.dontPlay}</button>
      )}
    </form>
  )
}
