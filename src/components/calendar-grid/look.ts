import { cn } from '@/lib/utils'

export const LOOK = {
  hover: 'hover:bg-emerald-pearl-pearl-white',
  sheet: 'bg-emerald-pearl-pure-white',
  focus: 'focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-emerald-pearl-emerald-green',
  picked: cn('bg-emerald-pearl-pearl-white shadow-[inset_0_0_0_1px_currentColor]'),
} as const
