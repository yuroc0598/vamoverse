"use client"
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Check, ChevronRight } from 'lucide-react'
import { toast } from 'sonner'
import { EpSectionHeading } from '@/components/emerald/controls'
import { EP } from '@/components/emerald/styles'
import { send } from '@/lib/client/actions'
import { patchOfferingChat } from '@/lib/chat-actions'
import { ask } from '@/lib/client/ask'
import { ARCHIVE_CHOICES, archiveChoiceLabel, type ArchiveAfterWeeks } from '@/lib/date-chats'
import { THREAD_INFO_COPY as C } from '@/lib/format'
import { cn } from '@/lib/utils'

const rowBody = 'flex min-h-[53px] w-full items-center gap-3 py-2 text-left text-[15px] font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-emerald-pearl-emerald-green disabled:text-emerald-pearl-readable'

function ModeConfirm({ mode }: { mode: 'one' | 'dates' }): { title: string; body: string } {
  if (mode === 'one') return { title: 'One chat for all dates?', body: 'General chat becomes the only chat. The chats of single dates are archived.' }
  return { title: 'One chat per date?', body: 'This chat becomes General chat, and each date gets a chat of its own.' }
}

export function ChatModeControls({ offeringId, chat, archiveAfterWeeks, boundary }: {
  offeringId: string
  chat: 'one' | 'dates'
  archiveAfterWeeks: ArchiveAfterWeeks
  boundary: string | null
}) {
  const router = useRouter()
  const [pending, setPending] = useState(false)
  const [pickingArchive, setPickingArchive] = useState(false)
  const session = { 'X-Page-Session': boundary }

  async function change(patch: { chat?: 'one' | 'dates'; archiveAfterWeeks?: ArchiveAfterWeeks }) {
    setPending(true)
    try {
      await send(patchOfferingChat, { path: { offeringId }, body: patch, headers: session })
      toast.success(C.saved)
      setPickingArchive(false)
      router.refresh()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
    } finally {
      setPending(false)
    }
  }

  async function pickMode(mode: 'one' | 'dates') {
    if (mode === chat || pending) return
    const confirm = ModeConfirm({ mode })
    if (!(await ask(`${confirm.title} ${confirm.body}`, 'Change'))) return
    await change({ chat: mode })
  }

  return (
    <section aria-label="Chat">
      <EpSectionHeading>Chat</EpSectionHeading>
      <ul className="space-y-2">
        <li>
          <button type="button" role="radio" aria-checked={chat === 'one'} disabled={pending} data-log="chatInfo.chatMode" onClick={() => void pickMode('one')}
            className={cn('flex min-h-[53px] w-full items-center gap-3 rounded-[14px] border px-4 py-2 text-left text-[15px] font-semibold', chat === 'one' ? 'border-[#4F7463] bg-[#F1F7F4]' : 'border-[#DBE5E0] bg-white', EP.text.title)}>
            <span className="min-w-0 flex-1">One chat for all dates</span>
            {chat === 'one' && <Check className="h-5 w-5 shrink-0 text-[#4F7463]" aria-hidden />}
          </button>
        </li>
        <li>
          <button type="button" role="radio" aria-checked={chat === 'dates'} disabled={pending} data-log="chatInfo.chatMode" onClick={() => void pickMode('dates')}
            className={cn('flex min-h-[53px] w-full items-center gap-3 rounded-[14px] border px-4 py-2 text-left text-[15px] font-semibold', chat === 'dates' ? 'border-[#4F7463] bg-[#F1F7F4]' : 'border-[#DBE5E0] bg-white', EP.text.title)}>
            <span className="min-w-0 flex-1">One chat per date<span className={cn('block text-[13px] font-normal', EP.text.secondary)}>Plus a General chat for everyone</span></span>
            {chat === 'dates' && <Check className="h-5 w-5 shrink-0 text-[#4F7463]" aria-hidden />}
          </button>
        </li>
        {chat === 'dates' && (
          <li className={EP.row}>
            <button type="button" aria-expanded={pickingArchive} disabled={pending} data-log="chatInfo.archiveAfter" onClick={() => setPickingArchive((v) => !v)}
              className={cn(rowBody, 'grid grid-cols-[minmax(0,1fr)_auto] gap-x-3', EP.text.title)}>
              <span className="col-start-1 row-start-1">Archive old date chats</span>
              <span className={cn('col-start-1 row-start-2 text-[13px] font-normal', EP.text.secondary)}>{archiveChoiceLabel(archiveAfterWeeks)}</span>
              <ChevronRight className="col-start-2 row-span-2 row-start-1 h-4 w-4 self-center text-emerald-pearl-readable" aria-hidden />
            </button>
            {pickingArchive && (
              <ul className="pb-2 pl-9">
                {ARCHIVE_CHOICES.map((weeks) => (
                  <li key={String(weeks)}>
                    <button type="button" role="radio" aria-checked={weeks === archiveAfterWeeks} disabled={pending} data-log="chatInfo.archivePick"
                      onClick={() => { if (weeks !== archiveAfterWeeks) void change({ archiveAfterWeeks: weeks }) }}
                      className={cn('flex min-h-11 w-full items-center gap-3 text-left text-sm', weeks === archiveAfterWeeks ? 'font-semibold text-emerald-pearl-text-on-white' : 'text-emerald-pearl-readable')}>
                      <span className={cn('grid h-5 w-5 place-items-center rounded-full border-2', weeks === archiveAfterWeeks ? 'border-emerald-pearl-emerald-green' : 'border-emerald-pearl-jade-mint')} aria-hidden>
                        {weeks === archiveAfterWeeks && <span className="h-2.5 w-2.5 rounded-full bg-emerald-pearl-emerald-green" />}
                      </span>
                      {archiveChoiceLabel(weeks)}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </li>
        )}
      </ul>
    </section>
  )
}
