import { cva, type VariantProps } from 'class-variance-authority'
import { PAGE_TITLE } from '@/components/page-title'

export const EP = {
  shell: 'flex min-h-[100dvh] flex-col bg-emerald-pearl-emerald-green text-emerald-pearl-text-on-green md:min-h-screen',
  hero: 'bg-ep-hero text-emerald-pearl-text-on-green',
  header: {
    base: 'flex items-center gap-2 px-4',
    list: 'min-h-[66px] pb-[10px] pt-[calc(10px+env(safe-area-inset-top))]',
    default: 'min-h-[62px] pb-[13px] pt-[calc(8px+env(safe-area-inset-top))]',
    calendar: 'min-h-[79px] pb-[10px] pt-[calc(14px+env(safe-area-inset-top))]',
    todo: 'min-h-[65px] pb-3 pt-[calc(8px+env(safe-area-inset-top))]',
    thread: 'min-h-[62px] pb-[13px] pt-[calc(8px+env(safe-area-inset-top))]',
  },
  title: {
    large: PAGE_TITLE,
    default: 'text-[clamp(19px,5.6vw,28px)] font-[750] tracking-[-0.035em]',
    thread: 'text-[19px] font-[750] leading-[1.16] tracking-[-0.035em]',
  },
  controls: 'grid min-w-0 gap-2 px-4 pb-[14px]',
  sheet: 'relative min-w-0 flex-1 rounded-t-[20px] bg-emerald-pearl-pure-white px-4 pb-[var(--shell-pad-bottom)] pt-[15px] text-emerald-pearl-text-on-white md:pb-[23px]',
  sheetFooter: 'border-t border-emerald-pearl-jade-mint/30 bg-emerald-pearl-pure-white px-4 text-emerald-pearl-text-on-white',
  text: {
    title: 'text-emerald-pearl-text-on-white',
    secondary: 'text-emerald-pearl-readable',
    link: 'text-emerald-pearl-emerald-green',
    danger: 'text-emerald-pearl-alert-red',
    onGreen: 'text-emerald-pearl-text-on-green',
    onGreenSub: 'text-emerald-pearl-on-green-sub',
    onGreenQuiet: 'text-white/75',
    lime: 'text-emerald-pearl-fresh-lime',
  },
  row: 'border-b border-emerald-pearl-jade-mint/30 last:border-b-0 hover:bg-emerald-pearl-pearl-white focus-visible:bg-emerald-pearl-pearl-white',
  pearlStrip: 'min-h-11 rounded-[10px] bg-emerald-pearl-pearl-white px-[7px] py-2 text-emerald-pearl-text-on-white',
  searchGreen: 'min-h-11 w-full rounded-xl border border-white/[0.48] bg-emerald-pearl-deep-emerald/30 py-[7px] pl-10 pr-2.5 text-white caret-white placeholder:text-white/75 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-pearl-fresh-lime',
  inputSheet: 'min-h-11 w-full rounded-xl border border-emerald-pearl-jade-mint/30 bg-emerald-pearl-pure-white px-3 text-emerald-pearl-text-on-white placeholder:text-emerald-pearl-readable focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-pearl-emerald-green',
  badge: 'rounded-[9px] bg-emerald-pearl-alert-red px-1.5 py-px text-[11px] font-bold leading-4 text-white',
  focusOnGreen: 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-pearl-fresh-lime',
  nav: {
    side: 'hidden w-60 flex-col border-r border-white/20 bg-emerald-pearl-deep-emerald text-white md:flex',
    sideHead: 'border-b border-white/20 p-5',
    sideItem: 'flex items-center gap-3 rounded-[11px] px-3 py-2.5 text-sm font-medium text-emerald-pearl-nav-inactive hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-pearl-fresh-lime',
    sideItemOn: 'flex items-center gap-3 rounded-[11px] bg-emerald-pearl-pure-white px-3 py-2.5 text-sm font-semibold text-emerald-pearl-emerald-green focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-pearl-fresh-lime',
    sideFoot: 'border-t border-white/20 p-4',
    sideUser: 'mb-3 truncate text-sm font-medium text-white',
    sideSignOut: 'flex items-center gap-2 text-sm text-emerald-pearl-nav-inactive hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-pearl-fresh-lime',
    bar: 'fixed inset-x-0 bottom-0 z-20 grid gap-[3px] border-t border-emerald-pearl-jade-mint/30 bg-emerald-pearl-deep-emerald px-[5px] pb-[max(12px,env(safe-area-inset-bottom))] pt-1.5 text-white md:hidden',
    tab: 'relative flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-[10px] py-1 text-center text-[11px] font-medium leading-[1.15] text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-pearl-fresh-lime',
    tabOn: 'font-[750] before:absolute before:left-1/2 before:top-0 before:h-[3px] before:w-[18px] before:-translate-x-1/2 before:rounded-[3px] before:bg-emerald-pearl-fresh-lime before:content-[""]',
  },
} as const

export const epButton = cva(
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-[10px] border px-4 text-[15px] font-semibold shadow-none transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-100',
  {
    variants: {
      surface: {
        green: 'focus-visible:outline-emerald-pearl-fresh-lime',
        sheet: 'focus-visible:outline-emerald-pearl-emerald-green',
      },
      variant: { primary: '', secondary: '', tinted: '', destructive: '' },
    },
    compoundVariants: [
      { surface: 'green', variant: 'primary', class: 'border-emerald-pearl-pure-white bg-emerald-pearl-pure-white text-emerald-pearl-emerald-green disabled:bg-white/[0.14] disabled:text-emerald-pearl-on-green-sub' },
      { surface: 'green', variant: 'secondary', class: 'border-white/45 bg-transparent text-white' },
      { surface: 'green', variant: 'tinted', class: 'border-transparent bg-white/[0.14] text-white' },
      { surface: 'sheet', variant: 'primary', class: 'border-transparent bg-emerald-pearl-emerald-green text-white disabled:bg-emerald-pearl-pearl-white disabled:text-emerald-pearl-readable' },
      { surface: 'sheet', variant: 'secondary', class: 'border-transparent bg-emerald-pearl-pearl-white text-emerald-pearl-text-on-white disabled:text-emerald-pearl-readable' },
      { surface: 'sheet', variant: 'tinted', class: 'border-transparent bg-emerald-pearl-pearl-white text-emerald-pearl-text-on-white' },
      { surface: 'sheet', variant: 'destructive', class: 'border-transparent bg-transparent text-emerald-pearl-alert-red disabled:bg-emerald-pearl-pearl-white disabled:text-emerald-pearl-readable' },
    ],
    defaultVariants: { surface: 'sheet', variant: 'primary' },
  },
)

export const epChip = cva(
  'inline-flex min-h-[39px] items-center justify-center rounded-[10px] border px-3 text-sm font-semibold shadow-none transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2',
  {
    variants: {
      surface: {
        green: 'focus-visible:outline-emerald-pearl-fresh-lime',
        sheet: 'focus-visible:outline-emerald-pearl-emerald-green',
      },
      selected: { true: '', false: '' },
    },
    compoundVariants: [
      { surface: 'green', selected: true, class: 'border-emerald-pearl-pure-white bg-emerald-pearl-pure-white text-emerald-pearl-emerald-green' },
      { surface: 'green', selected: false, class: 'border-transparent bg-white/[0.14] text-white' },
      { surface: 'sheet', selected: true, class: 'border-transparent bg-emerald-pearl-emerald-green text-white' },
      { surface: 'sheet', selected: false, class: 'border-transparent bg-emerald-pearl-pearl-white text-emerald-pearl-text-on-white' },
    ],
    defaultVariants: { surface: 'sheet', selected: false },
  },
)

export type EpButtonProps = VariantProps<typeof epButton>
export type EpChipProps = VariantProps<typeof epChip>
export type EpHeaderSize = keyof Pick<typeof EP.header, 'list' | 'default' | 'calendar' | 'todo' | 'thread'>
export type EpTitleSize = keyof typeof EP.title
