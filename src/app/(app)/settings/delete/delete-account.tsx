"use client"
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { useCommand } from '@/lib/client/api'
import { ACCOUNT_COPY, CONFIRM_COPY } from '@/lib/format'
import { ask } from '@/lib/client/ask'

export function DeleteAccount({ hasJuniors }: { hasJuniors: boolean }) {
  const router = useRouter()
  const remove = useCommand('account.delete')
  return (
    <Button variant="outline" disabled={remove.pending} onClick={async () => {
      if (!(await ask(hasJuniors ? ACCOUNT_COPY.deleteConfirm : ACCOUNT_COPY.deleteConfirmBare, CONFIRM_COPY.delete))) return
      if (await remove.run({ confirm: 'DELETE' })) {
        await fetch('/api/auth/signout', { method: 'POST' })
        router.replace('/')
      }
    }}>Delete my account</Button>
  )
}
