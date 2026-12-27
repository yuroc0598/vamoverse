"use client"
import { useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { toast } from 'sonner'
import { useThreadSurface } from '@/components/chat/thread-surface'
import { Sheet } from '@/components/sheet'
import { send as apiSend } from '@/lib/client/actions'
import { ADD_TO_GROUP_COPY as C } from '@/lib/format'
import { runWhileLive } from '@/lib/surface-life'
import { addThreadMembers } from '@/api/sdk.gen'
import type { StudentAddableChat } from '@/api/types.gen'

export function AddToGroupRow({ chats, memberUserId, memberName }: { chats: readonly StudentAddableChat[]; memberUserId: string; memberName: string }) {
  const [open, setOpen] = useState(false)
  const [pending, setPending] = useState<string | null>(null)
  const surface = useThreadSurface()

  async function add(chat: StudentAddableChat) {
    if (pending) return
    setPending(chat.threadId)
    await runWhileLive(surface.live, () => apiSend(addThreadMembers, { path: { threadId: chat.threadId }, body: { userIds: [memberUserId] } }), {
      onSuccess: () => {
        toast.success(C.added.replace('{name}', memberName).replace('{title}', chat.title))
        setOpen(false)
      },
      onError: (error) => toast.error(error instanceof Error ? error.message : 'Something went wrong.'),
      onSettled: () => setPending(null),
    })
  }

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="flex min-h-[60px] w-full items-center gap-3 py-2 text-left text-[16px] text-[#1D2124]">
        <span className="min-w-0 flex-1">{C.row}</span>
        <ChevronRight className="h-4 w-4 shrink-0 text-[#a8a9ae]" aria-hidden />
      </button>
      <Sheet title={C.title} open={open} onClose={() => setOpen(false)}>
        {chats.length ? (
          <ul>
            {chats.map((chat) => (
              <li key={chat.threadId} className="border-b border-[#ECEEEE] last:border-b-0">
                <button type="button" disabled={pending !== null} onClick={() => add(chat)}
                  className="flex min-h-[60px] w-full items-center gap-3 py-2 text-left text-[16px] text-[#1D2124] disabled:opacity-50">
                  <span className="min-w-0 flex-1">{chat.title}</span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-[#a8a9ae]" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-[#646B6F]">{C.none}</p>}
      </Sheet>
    </>
  )
}
