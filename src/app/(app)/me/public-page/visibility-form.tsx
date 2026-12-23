"use client"
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { CheckboxField } from '@/components/ui/field'
import { useAction } from '@/lib/client/actions'
import { updateCoachPage } from '@/api/sdk.gen'
import { PUBLIC_EDIT_COPY as C } from '@/lib/format'

export function VisibilityForm({ showCredentials, showUpcoming }: { showCredentials: boolean; showUpcoming: boolean }) {
  const router = useRouter()
  const save = useAction(updateCoachPage, { success: C.saved })
  const [creds, setCreds] = useState(showCredentials)
  const [upcoming, setUpcoming] = useState(showUpcoming)
  const toggle = async (next: { showCredentials?: boolean; showUpcoming?: boolean }) => {
    if (next.showCredentials !== undefined) setCreds(next.showCredentials)
    if (next.showUpcoming !== undefined) setUpcoming(next.showUpcoming)
    const updated = await save.run({ body: next })
    if (updated) {
      if (updated.showCredentials !== undefined) setCreds(updated.showCredentials)
      if (updated.showUpcoming !== undefined) setUpcoming(updated.showUpcoming)
      router.refresh()
    } else {
      setCreds(showCredentials)
      setUpcoming(showUpcoming)
    }
  }
  return (
    <div className="space-y-4">
      <CheckboxField
        label={C.showCredentials}
        hint={creds ? undefined : C.sectionOff}
        checked={creds}
        disabled={save.pending}
        onChange={(e) => toggle({ showCredentials: e.target.checked })}
      />
      <CheckboxField
        label={C.showUpcoming}
        hint={upcoming ? undefined : C.sectionOff}
        checked={upcoming}
        disabled={save.pending}
        onChange={(e) => toggle({ showUpcoming: e.target.checked })}
      />
    </div>
  )
}

export function HiddenSessions({ sessions }: { sessions: { id: string; title: string }[] }) {
  const router = useRouter()
  const save = useAction(updateCoachPage, { success: C.saved })
  if (!sessions.length) return <p className="text-sm text-muted-foreground">{C.noHidden}</p>
  return (
    <div className="space-y-2">
      <p className="text-sm text-muted-foreground">{C.hiddenNote}</p>
      {sessions.map((s) => (
        <div key={s.id} className="flex items-center justify-between gap-3 rounded-xl border bg-white p-3 text-sm">
          <span className="min-w-0 flex-1 truncate font-medium">{s.title}</span>
          <Button
            variant="outline"
            size="sm"
            disabled={save.pending}
            onClick={async () => {
              if (await save.run({ body: { unhideSessionId: s.id } })) router.refresh()
            }}
          >
            {C.unhide}
          </Button>
        </div>
      ))}
    </div>
  )
}
