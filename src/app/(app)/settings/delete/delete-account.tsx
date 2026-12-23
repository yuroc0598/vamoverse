"use client"
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { send, useAction } from '@/lib/client/actions'
import { deleteAccount, signOut } from '@/api/sdk.gen'
import { ACCOUNT_COPY, CONFIRM_COPY } from '@/lib/format'
import { ask } from '@/lib/client/ask'

export function DeleteAccount({ hasJuniors }: { hasJuniors: boolean }) {
  const router = useRouter()
  const remove = useAction(deleteAccount)
  return (
    <Button variant="outline" disabled={remove.pending} onClick={async () => {
      if (!(await ask(hasJuniors ? ACCOUNT_COPY.deleteConfirm : ACCOUNT_COPY.deleteConfirmBare, CONFIRM_COPY.delete))) return
      if (await remove.run({ body: { confirm: 'DELETE' } })) {
        await send(signOut, {}).catch(() => undefined)
        router.replace('/')
      }
    }}>Delete my account</Button>
  )
}
