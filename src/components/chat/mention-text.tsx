import { mentionSegments } from '@/lib/mentions'
import { cn } from '@/lib/utils'

export function MentionText({ text, spans, mine = false }: { text: string; spans?: unknown; mine?: boolean }) {
  return (
    <>
      {mentionSegments(text, spans).map((part, i) => part.mention
        ? <mark key={i} className={cn('rounded-[3px] px-0.5', mine ? 'bg-[#E8F6EF] text-[#1D2124]' : 'bg-[#FFFFFF] text-[#61686B]')}>{part.text}</mark>
        : part.text)}
    </>
  )
}
