"use client"
import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import { GROUP_REPORT_COPY } from '@/lib/format'

const REASONS = ['spam', 'harassment', 'other'] as const

export function ReportReasons({ threadId, select }: { threadId: string; select: string | null }) {
  const suffix = (reason: string) => `/messages/${threadId}/report/messages?reason=${reason}${select ? `&select=${encodeURIComponent(select)}` : ''}`
  return (
    <div className="space-y-4">
      <ul className={'divide-y overflow-hidden rounded-2xl border bg-white'}>
        {REASONS.map((reason) => (
          <li key={reason}>
            <Link href={suffix(reason)} prefetch={false} data-log="report.reason"
              className="flex min-h-[53px] w-full items-center justify-between gap-3 px-4 py-2 text-left text-[15px] font-semibold">
              <span>{GROUP_REPORT_COPY.reasons[reason]}</span>
              <ChevronRight className="h-5 w-5 shrink-0 text-emerald-pearl-readable" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
    </div>
  )
}
