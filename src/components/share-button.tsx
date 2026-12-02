"use client"
import { Share2 } from 'lucide-react'
import { cn } from '@/lib/utils'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'

export function ShareButton({ title, url, label = 'Share', className }: { title: string; url?: string; label?: string; className?: string }) {
  return (
    <Button variant="outline" size="sm" className={cn('h-11', className)} onClick={async () => {
      const link = url ?? window.location.href
      if (navigator.share) {
        await navigator.share({ title, url: link }).catch(() => undefined)
        return
      }
      await navigator.clipboard.writeText(link)
      toast.success('Link copied')
    }}>
      <Share2 className="mr-2 h-4 w-4" aria-hidden /> {label}
    </Button>
  )
}
