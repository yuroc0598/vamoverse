import { mentionSegments } from '@/lib/mentions'
import { cn } from '@/lib/utils'

export function MentionText({ text, spans, mine = false }: { text: string; spans?: unknown; mine?: boolean }) {
  return (
    <>
      {mentionSegments(text, spans).map((part, i) => part.mention
        ? <mark key={i} className={cn('rounded-[3px] px-0.5', mine ? 'bg-[#ffeddc] text-[#712a11]' : 'bg-[#fff1db] text-[#7c2d12]')}>{part.text}</mark>
        : part.text)}
    </>
  )
}
