"use client"
import { useState } from 'react'
import { CONNECTOR_COPY as C } from '@/lib/format'

export function CopyAddress({ url }: { url: string }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
    } catch {
      setCopied(false)
    }
  }
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-3 rounded-[16px] bg-white p-4">
        <span className="min-w-0 flex-1 break-all text-[13px] text-[#1D2124]">{url}</span>
        <button type="button" data-log="agent.copyAddress" onClick={() => void copy()}
          className="flex h-[44px] shrink-0 items-center rounded-[14px] bg-[#4F7463] px-5 text-[15px] font-semibold text-white">
          {C.copyAddress}
        </button>
      </div>
      {copied && <p role="status" className="text-[13px] text-[#61686B]">{C.addressCopied}</p>}
    </div>
  )
}
