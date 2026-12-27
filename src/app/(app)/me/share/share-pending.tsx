'use client'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { send } from '@/lib/client/actions'
import { removeShareText, resendShareText } from '@/api/sdk.gen'
import { INVITE_PAGE_COPY as C } from '@/lib/format'

export function SharePendingRow({ inviteId, name, address, when, sent, canSend }: { inviteId: string; name: string | null; address: string; when: string | null; sent: boolean; canSend: boolean }) {
  const router = useRouter()
  return (
    <div className="flex min-h-[56px] items-center gap-2 px-4 py-2">
      <span className="min-w-0 flex-1">
        {name ? (
          <>
            <span className="block text-[17px] text-[#1D2124]">{name}</span>
            <span className="block text-[13px] text-[#646B6F]">{address}</span>
            {when && <span className="block text-[13px] text-[#646B6F]">{when}</span>}
          </>
        ) : (
          <>
            <span className="block text-[17px] text-[#1D2124]">{address}</span>
            {when && <span className="block text-[13px] text-[#646B6F]">{when}</span>}
          </>
        )}
      </span>
      {canSend && (
        <button type="button" data-log="share.resend" onClick={async () => {
          try {
            await send(resendShareText, { path: { inviteId } }, crypto.randomUUID())
            router.refresh()
          } catch (error) {
            toast.error(error instanceof Error ? error.message : 'Something went wrong.')
          }
        }} className={sent
          ? 'relative flex h-9 shrink-0 items-center rounded-full bg-[#E8F0EB] px-4 text-sm font-semibold text-[#24473B] after:absolute after:-inset-y-[4px] after:inset-x-0 after:content-[""]'
          : 'relative flex h-9 shrink-0 items-center rounded-full bg-[#4F7463] px-4 text-sm font-semibold text-white after:absolute after:-inset-y-[4px] after:inset-x-0 after:content-[""]'}>
          {sent ? C.resend : C.send}
        </button>
      )}
      <button type="button" data-log="share.remove" onClick={async () => {
        try {
          await send(removeShareText, { path: { inviteId } })
          router.refresh()
        } catch (error) {
          toast.error(error instanceof Error ? error.message : 'Something went wrong.')
        }
      }} className="relative flex h-9 shrink-0 items-center rounded-full bg-[#E8F0EB] px-4 text-sm font-semibold text-[#646B6F] after:absolute after:-inset-y-[4px] after:inset-x-0 after:content-['']">
        {C.remove}
      </button>
    </div>
  )
}
