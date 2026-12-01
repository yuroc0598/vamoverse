"use client"
import { useState } from 'react'
import { Copy } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { COPY_LINK_COPY } from '@/lib/format'

export function CopyButton({ text, label = COPY_LINK_COPY.copy }: { text: string; label?: string }) {
  const [manual, setManual] = useState(false)
  return (
    <>
      <Button type="button" variant="outline" size="sm" onClick={async () => {
        try {
          await navigator.clipboard.writeText(text)
          setManual(false)
          toast.success(COPY_LINK_COPY.copied)
        } catch {
          setManual(true)
          toast.error(COPY_LINK_COPY.failed)
        }
      }}>
        <Copy className="mr-2 h-4 w-4" aria-hidden /> {label}
      </Button>
      {manual && (
        <input readOnly autoFocus aria-label={COPY_LINK_COPY.label} value={text} onFocus={(e) => e.currentTarget.select()}
          className="w-full basis-full rounded-lg border bg-white px-3 py-2 text-base sm:text-sm" />
      )}
    </>
  )
}
