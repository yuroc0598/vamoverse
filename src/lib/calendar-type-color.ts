import type { ScopeItem } from './calendar-scope'

// Build 72 item 13: calendar colours by type. Literal Tailwind classes only
// (computed class strings are invisible to the Tailwind scanner).
export type CalendarKind = ScopeItem['kind']

export const TYPE_DOT: Record<CalendarKind, string> = {
  lesson: 'block h-1.5 w-1.5 rounded-full bg-[#1F5FA8]',
  group: 'block h-1.5 w-1.5 rounded-full bg-[#6B3FA0]',
  hitting: 'block h-1.5 w-1.5 rounded-full bg-[#8A5A00]',
  camp: 'block h-1.5 w-1.5 rounded-full bg-[#0B6E73]',
  tournament: 'block h-1.5 w-1.5 rounded-full bg-[#93348F]',
}

// 3 pt left edge that does not move layout (inset shadow, no border width).
export const TYPE_EDGE: Record<CalendarKind, string> = {
  lesson: 'shadow-[inset_3px_0_0_#1F5FA8]',
  group: 'shadow-[inset_3px_0_0_#6B3FA0]',
  hitting: 'shadow-[inset_3px_0_0_#8A5A00]',
  camp: 'shadow-[inset_3px_0_0_#0B6E73]',
  tournament: 'shadow-[inset_3px_0_0_#93348F]',
}

export const TYPE_BAR: Record<CalendarKind, string> = {
  lesson: 'bg-[#1F5FA8]',
  group: 'bg-[#6B3FA0]',
  hitting: 'bg-[#8A5A00]',
  camp: 'bg-[#0B6E73]',
  tournament: 'bg-[#93348F]',
}

// Build 83 A-web: the type glyphs render in their calendar colour.
export const TYPE_TEXT: Record<CalendarKind, string> = {
  lesson: 'text-[#1F5FA8]',
  group: 'text-[#6B3FA0]',
  hitting: 'text-[#8A5A00]',
  camp: 'text-[#0B6E73]',
  tournament: 'text-[#93348F]',
}

export const TYPE_FILL: Record<CalendarKind, string> = {
  lesson: 'bg-[#E7F0FB]',
  group: 'bg-[#F0EAFA]',
  hitting: 'bg-[#FBF1DA]',
  camp: 'bg-[#DFF3F2]',
  tournament: 'bg-[#F7E8F6]',
}

export const GRID_FILL: Record<CalendarKind, string> = {
  lesson: 'bg-[#D5E3F4]',
  group: 'bg-[#E4DBF2]',
  hitting: 'bg-[#FBF1DA]',
  camp: 'bg-[#DFF3F2]',
  tournament: 'bg-[#F7E8F6]',
}

export const TYPE_HOVER: Record<CalendarKind, string> = {
  lesson: 'hover:bg-[#E7F0FB]',
  group: 'hover:bg-[#F0EAFA]',
  hitting: 'hover:bg-[#FBF1DA]',
  camp: 'hover:bg-[#DFF3F2]',
  tournament: 'hover:bg-[#F7E8F6]',
}

export const TYPE_HOLLOW: Record<CalendarKind, string> = {
  lesson: 'block h-1.5 w-1.5 rounded-full border-2 border-[#1F5FA8]',
  group: 'block h-1.5 w-1.5 rounded-full border-2 border-[#6B3FA0]',
  hitting: 'block h-1.5 w-1.5 rounded-full border-2 border-[#8A5A00]',
  camp: 'block h-1.5 w-1.5 rounded-full border-2 border-[#0B6E73]',
  tournament: 'block h-1.5 w-1.5 rounded-full border-2 border-[#93348F]',
}

export const TYPE_DASHED: Record<CalendarKind, string> = {
  lesson: 'border border-dashed border-[#1F5FA8]',
  group: 'border border-dashed border-[#6B3FA0]',
  hitting: 'border border-dashed border-[#8A5A00]',
  camp: 'border border-dashed border-[#0B6E73]',
  tournament: 'border border-dashed border-[#93348F]',
}
