"use client"
import { Copy } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { COPY_LINK_COPY } from '@/lib/format'

export function CopyButton({ text, label = COPY_LINK_COPY.copy }: { text: string; label?: string }) {
  return (
    <Button type="button" variant="outline" size="sm" onClick={async () => {
      await navigator.clipboard.writeText(text).then(() => toast.success(COPY_LINK_COPY.copied), () => undefined)
    }}>
      <Copy className="mr-2 h-4 w-4" aria-hidden /> {label}
    </Button>
  )
}
