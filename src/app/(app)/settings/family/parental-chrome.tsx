'use client'
import Link from 'next/link'
import { ChevronLeft } from 'lucide-react'
import { cn } from '@/lib/utils'

export function ParentalWrap({ children }: { children: React.ReactNode }) {
  return (
    <div className="-m-4 min-h-screen bg-[#F5F6F6] p-4 md:-m-6 md:p-6">
      <div className="mx-auto w-full max-w-[688px] space-y-5">{children}</div>
    </div>
  )
}

export function ParentalHeader({ backHref, backLabel, onBack, title }: { backHref?: string; backLabel: string; onBack?: () => void; title: string }) {
  const backClass = 'flex h-11 w-11 items-center justify-center text-[#1D2124] hover:opacity-70'
  return (
    <div className="grid h-[52px] grid-cols-[44px_1fr_44px] items-center">
      {onBack ? (
        <button type="button" aria-label={backLabel} data-log="family.back" onClick={onBack} className={backClass}>
          <ChevronLeft className="h-6 w-6" aria-hidden />
        </button>
      ) : (
        <Link href={backHref ?? '/settings'} aria-label={backLabel} data-log="me.subBack" className={backClass}>
          <ChevronLeft className="h-6 w-6" aria-hidden />
        </Link>
      )}
      <h1 className="text-center text-[17px] font-semibold text-[#1D2124]">{title}</h1>
      <span aria-hidden />
    </div>
  )
}

export function ParentalCard({ label, children }: { label?: string; children: React.ReactNode }) {
  return (
    <section aria-label={label} className="rounded-2xl bg-white px-4 py-2">
      {children}
    </section>
  )
}

export const PARENTAL_ROW_DIVIDER = 'border-b border-[#ECEEEE] py-3 last:border-b-0'
export const PARENTAL_FIELD_LABEL = 'mb-1 block text-[13px] font-medium text-[#646B6F]'
export const PARENTAL_FIELD_INPUT = 'h-11 w-full bg-transparent text-[17px] text-[#1D2124] outline-none'
export const PARENTAL_FIELD_ERROR = 'mt-1 text-sm text-[#A3262B]'

export function ParentalError({ id, message }: { id: string; message: string | null }) {
  if (!message) return null
  return <p id={id} role="alert" className={PARENTAL_FIELD_ERROR}>{message}</p>
}

export function ManageSwitch({ label, checked, onChange, invalid, describedBy }: { label: string; checked: boolean; onChange: (next: boolean) => void; invalid?: boolean; describedBy?: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-describedby={describedBy} data-log="family.manageSwitch"
      onClick={() => onChange(!checked)} className="flex min-h-11 w-full items-center justify-between gap-3 py-2 text-left text-[17px] text-[#1D2124]">
      <span className="min-w-0 flex-1">{label}</span>
      <span className={cn('relative h-[30px] w-[50px] shrink-0 rounded-full transition-colors', checked ? 'bg-[#4F7463]' : 'bg-[#DFE3E2]', invalid && 'ring-2 ring-[#A3262B] ring-offset-2')} aria-hidden>
        <span className={cn('absolute top-[2px] h-[26px] w-[26px] rounded-full bg-white shadow transition-all', checked ? 'left-[22px]' : 'left-[2px]')} />
      </span>
    </button>
  )
}
