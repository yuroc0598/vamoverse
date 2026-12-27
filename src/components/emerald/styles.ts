import { cva, type VariantProps } from 'class-variance-authority'

export const EP = {
  shell: 'flex min-h-[100dvh] flex-col bg-white text-emerald-pearl-text-on-white max-md:pb-[var(--tab-bar-height,calc(62px+env(safe-area-inset-bottom)))] md:min-h-screen',
  shellGrey: 'flex min-h-[100dvh] flex-col bg-emerald-pearl-page text-emerald-pearl-text-on-white max-md:pb-[var(--tab-bar-height,calc(62px+env(safe-area-inset-bottom)))] md:min-h-screen',
  hero: 'bg-ep-hero text-emerald-pearl-text-on-white',
  heroDark: 'bg-ep-hero-dark text-emerald-pearl-text-on-green',
  pinned: 'sticky top-0 z-10',
  header: {
    base: 'flex items-center gap-2 px-4',
    list: 'min-h-[66px] pb-[10px] pt-[calc(10px+env(safe-area-inset-top))]',
    default: 'min-h-[62px] pb-[13px] pt-[calc(8px+env(safe-area-inset-top))]',
    calendar: 'min-h-[79px] pb-[10px] pt-[calc(14px+env(safe-area-inset-top))]',
    todo: 'min-h-[65px] pb-3 pt-[calc(8px+env(safe-area-inset-top))]',
    thread: 'min-h-[62px] pb-[13px] pt-[calc(8px+env(safe-area-inset-top))]',
  },
  title: {
    large: 'text-[2.15rem] font-[760] leading-[1.12] tracking-[-0.045em]',
    default: 'text-[clamp(19px,5.6vw,28px)] font-[750] tracking-[-0.035em]',
    thread: 'text-[19px] font-[750] leading-[1.16] tracking-[-0.035em]',
    detail: 'text-[28px] font-[750] leading-[1.16] tracking-[-0.035em]',
  },
  controls: 'grid min-w-0 gap-2 px-4 pb-[14px]',
  sheet: 'relative min-w-0 flex-1 bg-emerald-pearl-pure-white px-4 pb-[23px] pt-[15px] text-emerald-pearl-text-on-white',
  sheetGrey: 'relative min-w-0 flex-1 bg-emerald-pearl-page px-4 pb-[23px] pt-[15px] text-emerald-pearl-text-on-white',
  sheetDark: 'relative min-w-0 flex-1 rounded-t-[20px] bg-emerald-pearl-page px-4 pb-[23px] pt-[15px] text-emerald-pearl-text-on-white',
  sheetAuth: 'flex flex-col',
  sheetFooter: 'sticky bottom-[var(--tab-bar-height,calc(62px+env(safe-area-inset-bottom)))] z-10 border-t border-emerald-pearl-line bg-emerald-pearl-pure-white px-4 py-2 text-emerald-pearl-text-on-white md:bottom-0',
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
  row: 'border-b border-emerald-pearl-line last:border-b-0 hover:bg-emerald-pearl-pearl-white focus-visible:bg-emerald-pearl-pearl-white',
  settingsRow: 'flex min-h-[53px] items-center gap-3 py-2',
  bar: 'flex h-[52px] shrink-0 items-center gap-2 bg-emerald-pearl-page px-4',
  barTitle: 'min-w-0 flex-1 text-center text-[17px] font-semibold text-emerald-pearl-text-on-white',
  barBack: 'grid h-11 w-11 shrink-0 place-items-center text-emerald-pearl-text-on-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-pearl-emerald-green',
  sectionHeading: 'pb-1.5 pt-4 text-[13px] font-bold tracking-[0.01em] text-emerald-pearl-readable',
  back: 'flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white p-0 text-emerald-pearl-fir focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-pearl-emerald-green',
  notice: 'rounded-[10px] bg-[#FFF5DF] px-3 py-2 text-[14px] font-medium leading-snug text-[#674709]',
  pearlStrip: 'min-h-11 rounded-[10px] bg-emerald-pearl-pearl-white px-[7px] py-2 text-emerald-pearl-text-on-white',
  searchGreen: 'min-h-11 w-full rounded-xl border border-emerald-pearl-line bg-white py-[7px] pl-10 pr-2.5 text-[16px] text-emerald-pearl-text-on-white caret-emerald-pearl-emerald-green placeholder:text-emerald-pearl-readable focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-pearl-emerald-green',
  authPrefix: 'border-r border-emerald-pearl-line pr-2.5',
  inputAuth: 'min-h-[52px] w-full rounded-xl border border-emerald-pearl-sage bg-white px-3 text-emerald-pearl-text-on-white placeholder:text-emerald-pearl-readable focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-pearl-emerald-green',
  inputSheet: 'min-h-11 w-full rounded-xl border border-emerald-pearl-line bg-emerald-pearl-pure-white px-3 text-emerald-pearl-text-on-white placeholder:text-emerald-pearl-readable focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-pearl-emerald-green',
  authCodeButton: 'border-emerald-pearl-sage bg-white',
  confirm: {
    scrim: 'fixed inset-0 z-50 flex items-center justify-center bg-emerald-pearl-text-on-white/[0.28] p-4',
    surface: 'w-full max-w-[330px] overflow-hidden rounded-[20px] bg-emerald-pearl-pure-white text-emerald-pearl-text-on-white shadow-none',
    top: 'bg-ep-hero px-5 pb-[14px] pt-[18px]',
    title: 'text-[20px] font-bold leading-[1.3] text-emerald-pearl-text-on-white',
    body: 'px-5 pt-3 text-[13px] leading-[1.5] text-[#646B6F]',
    actions: 'grid gap-2 px-5 pb-5 pt-4',
    alertSurface: 'w-full max-w-[330px] overflow-hidden rounded-[20px] bg-white text-center text-emerald-pearl-text-on-white shadow-none',
    alertTitle: 'px-5 pt-5 text-[20px] font-bold leading-[1.3] text-emerald-pearl-text-on-white',
    alertBody: 'px-5 pb-4 pt-1 text-[13px] leading-[1.5] text-[#646B6F]',
    alertRow: 'grid grid-cols-2 divide-x divide-emerald-pearl-line border-t border-emerald-pearl-line',
    alertGo: 'min-h-12 w-full text-[15px] font-semibold text-emerald-pearl-emerald-green',
    alertDanger: 'min-h-12 w-full text-[15px] font-semibold text-emerald-pearl-alert-red',
  },
  todoCheck: 'flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full border-2 border-emerald-pearl-jade-mint',
  todoCheckDone: 'border-emerald-pearl-emerald-green bg-emerald-pearl-emerald-green text-white',
  hairline: 'border-emerald-pearl-line',
  block: 'rounded-lg bg-emerald-pearl-pearl-white text-emerald-pearl-text-on-white',
  pendingBlock: 'rounded-lg border border-dashed border-emerald-pearl-secondary-text-on-white bg-emerald-pearl-pure-white text-emerald-pearl-text-on-white',
  dot: 'h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-pearl-emerald-green',
  dotLime: 'h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-pearl-fresh-lime',
  cellSelected: 'bg-emerald-pearl-pearl-white font-bold text-emerald-pearl-emerald-green',
  tag: 'inline-flex items-center rounded-md bg-emerald-pearl-pearl-white px-1.5 py-0.5 align-middle text-[11px] font-semibold leading-4 text-emerald-pearl-text-on-white',
  menu: {
    panel: 'z-30 min-w-48 overflow-hidden rounded-[14px] bg-emerald-pearl-pure-white py-1 text-emerald-pearl-text-on-white shadow-[0_5px_20px_rgb(29_33_36/0.18)]',
    item: 'flex min-h-11 items-center gap-3 px-4 text-sm text-emerald-pearl-text-on-white hover:bg-emerald-pearl-pearl-white focus-visible:bg-emerald-pearl-pearl-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-pearl-emerald-green',
  },
  badge: 'rounded-[9px] bg-emerald-pearl-alert-red px-1.5 py-px text-[11px] font-bold leading-4 text-white',
  focusOnSheet: 'focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-emerald-pearl-emerald-green',
  focusOnGreen: 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-pearl-fresh-lime',
  nav: {
    side: 'hidden w-[166px] shrink-0 flex-col border-r border-emerald-pearl-line bg-[#F7FAF8] px-[10px] pb-3 pt-[18px] text-emerald-pearl-pine md:sticky md:top-0 md:flex md:h-screen md:self-start md:overflow-y-auto',
    sideHead: 'px-1.5 pb-[10px] text-[17.92px] font-bold tracking-[-0.035em]',
    sideItem: 'flex min-h-11 items-center gap-2 rounded-xl px-2 py-[9px] text-[15px] font-medium text-emerald-pearl-pine hover:bg-emerald-pearl-line/50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-pearl-emerald-green',
    sideItemOn: 'flex min-h-11 items-center gap-2 rounded-xl bg-[#D7EFE2] px-2 py-[9px] text-[15px] font-[730] text-emerald-pearl-pine focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-pearl-emerald-green',
    sideFoot: 'border-t border-emerald-pearl-line px-1.5 pt-4',
    sideNarrow: 'w-[139px] max-[905px]:w-[65px]',
    sideItemNarrow: 'relative max-[905px]:justify-center max-[905px]:px-0',
    sideLabelNarrow: 'max-[905px]:hidden',
    sideHeadNarrow: 'max-[905px]:[&_span]:hidden',
    sideFootNarrow: 'max-[905px]:hidden',
    sideBadgeNarrow: 'min-[906px]:ml-auto max-[905px]:absolute max-[905px]:right-[2px] max-[905px]:top-[2px]',
    sideName: 'truncate text-sm font-semibold text-emerald-pearl-text-on-white',
    sideHandle: 'truncate text-xs text-emerald-pearl-readable',
    sideBadge: 'rounded-[9px] bg-emerald-pearl-alert-red px-1.5 py-px text-[12px] font-bold leading-4 text-white',
    bar: 'fixed inset-x-0 bottom-0 z-20 grid min-h-[66px] gap-[3px] border-t border-emerald-pearl-line bg-white px-[5px] pb-[max(12px,env(safe-area-inset-bottom))] pt-1.5 md:hidden',
    tab: 'relative flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-[10px] py-1 text-center text-[11px] font-medium leading-[1.15] text-emerald-pearl-readable focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-pearl-emerald-green',
    tabOn: 'font-[750] text-emerald-pearl-emerald-green after:absolute after:bottom-1 after:left-1/2 after:h-[3px] after:w-[22px] after:-translate-x-1/2 after:rounded-[3px] after:bg-emerald-pearl-sage after:content-[""]',
    tabBadge: 'rounded-[9px] bg-emerald-pearl-alert-red px-1 py-px text-[10px] font-bold leading-[14px] text-white',
  },
} as const

export const epButton = cva(
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-[10px] border px-4 text-[15px] font-semibold shadow-none transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-100',
  {
    variants: {
      surface: {
        green: 'focus-visible:outline-emerald-pearl-emerald-green',
        sheet: 'focus-visible:outline-emerald-pearl-emerald-green',
      },
      variant: { primary: '', secondary: '', tinted: '', destructive: '', destructiveFilled: '', outline: '', cancel: '', choice: '', choiceRed: '' },
      size: { default: '', auth: 'min-h-[52px] rounded-xl', question: 'min-h-12 w-full rounded-xl' },
    },
    compoundVariants: [
      { surface: 'green', variant: 'primary', class: 'border-emerald-pearl-pure-white bg-emerald-pearl-pure-white text-emerald-pearl-emerald-green disabled:bg-white/[0.14] disabled:text-emerald-pearl-on-green-sub' },
      { surface: 'green', variant: 'secondary', class: 'border-emerald-pearl-line bg-white text-emerald-pearl-fir' },
      { surface: 'green', variant: 'tinted', class: 'border-transparent bg-transparent text-emerald-pearl-fir' },
      { surface: 'sheet', variant: 'primary', class: 'border-transparent bg-emerald-pearl-emerald-green text-white disabled:bg-emerald-pearl-pearl-white disabled:text-emerald-pearl-readable' },
      { surface: 'sheet', variant: 'secondary', class: 'border-transparent bg-emerald-pearl-pearl-white text-clay-700 disabled:text-emerald-pearl-readable' },
      { surface: 'sheet', variant: 'tinted', class: 'border-transparent bg-emerald-pearl-pearl-white text-clay-700' },
      { surface: 'sheet', variant: 'cancel', class: 'border-emerald-pearl-emerald-green bg-white text-emerald-pearl-emerald-green disabled:text-emerald-pearl-readable' },
      { surface: 'sheet', variant: 'choice', class: 'border-emerald-pearl-emerald-green bg-white text-emerald-pearl-emerald-green' },
      { surface: 'sheet', variant: 'choiceRed', class: 'border-emerald-pearl-sage bg-white text-emerald-pearl-alert-red' },
      { surface: 'sheet', variant: 'outline', class: 'border-emerald-pearl-line bg-emerald-pearl-pearl-white text-emerald-pearl-text-on-white disabled:text-emerald-pearl-readable' },
      { surface: 'sheet', variant: 'destructiveFilled', class: 'border-emerald-pearl-sage bg-white text-emerald-pearl-alert-red disabled:bg-emerald-pearl-pearl-white disabled:text-emerald-pearl-readable' },
      { surface: 'sheet', variant: 'destructive', class: 'border-transparent bg-transparent text-emerald-pearl-alert-red disabled:bg-emerald-pearl-pearl-white disabled:text-emerald-pearl-readable' },
    ],
    defaultVariants: { surface: 'sheet', variant: 'primary', size: 'default' },
  },
)

export const epChip = cva(
  'inline-flex min-h-[39px] items-center justify-center rounded-[10px] border px-3 text-sm font-semibold shadow-none transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2',
  {
    variants: {
      surface: {
        green: 'focus-visible:outline-emerald-pearl-emerald-green',
        sheet: 'focus-visible:outline-emerald-pearl-emerald-green',
      },
      selected: { true: '', false: '' },
    },
    compoundVariants: [
      { surface: 'green', selected: true, class: 'border-transparent bg-emerald-pearl-emerald-green text-white' },
      { surface: 'green', selected: false, class: 'border-emerald-pearl-line bg-white text-emerald-pearl-text-on-white' },
      { surface: 'sheet', selected: true, class: 'border-transparent bg-emerald-pearl-emerald-green text-white' },
      { surface: 'sheet', selected: false, class: 'border-transparent bg-emerald-pearl-pearl-white text-emerald-pearl-text-on-white' },
    ],
    defaultVariants: { surface: 'sheet', selected: false },
  },
)

export type EpButtonProps = VariantProps<typeof epButton>
export type EpChipProps = VariantProps<typeof epChip>

export const epMintChip = cva(
  'inline-flex h-8 items-center justify-center gap-1.5 rounded-[18px] px-3 text-[13px] font-[570] transition-colors',
  {
    variants: {
      selected: { true: '', false: '' },
    },
    compoundVariants: [
      { selected: true, class: 'bg-[#456E59] text-white' },
      { selected: false, class: 'bg-white/[0.74] text-[#254A38]' },
    ],
    defaultVariants: { selected: false },
  },
)

export type EpMintChipProps = VariantProps<typeof epMintChip>

export const mintTap = 'flex min-h-11 min-w-11 items-center justify-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#254A38]'
export type EpHeaderSize = keyof Pick<typeof EP.header, 'list' | 'default' | 'calendar' | 'todo' | 'thread'>
export type EpTitleSize = keyof typeof EP.title
