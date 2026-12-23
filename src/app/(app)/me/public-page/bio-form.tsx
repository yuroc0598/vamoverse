"use client"
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { TextAreaField } from '@/components/ui/field'
import { useAction } from '@/lib/client/actions'
import { updateCoachSettings } from '@/api/sdk.gen'
import { PUBLIC_EDIT_COPY as C } from '@/lib/format'

export function BioForm({ bio }: { bio: string }) {
  const router = useRouter()
  const save = useAction(updateCoachSettings, { success: C.saved })
  const [value, setValue] = useState(bio)
  return (
    <form className="space-y-3" onSubmit={async (e) => {
      e.preventDefault()
      if (await save.run({ body: { bio: value } })) router.refresh()
    }}>
      <TextAreaField label={C.bio} rows={5} value={value} onChange={(e) => setValue(e.target.value)} />
      <Button disabled={save.pending || value === bio} data-log="publicPage.saveBio">{save.pending ? C.saving : C.save}</Button>
    </form>
  )
}
