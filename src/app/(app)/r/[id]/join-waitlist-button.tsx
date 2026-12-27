'use client'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { joinRegistrationWaitlist } from '@/lib/client/registration-calls'
import { EVENT_MINE_COPY } from '@/lib/format'

export function JoinWaitlistButton({ registrationId }: { registrationId: string }) {
  const router = useRouter()
  const [pending, setPending] = useState(false)
  return (
    <Button
      disabled={pending}
      onClick={async () => {
        if (pending) return
        setPending(true)
        try {
          await joinRegistrationWaitlist(registrationId)
          toast.success(EVENT_MINE_COPY.waitlisted)
          router.refresh()
        } catch (error) {
          toast.error(error instanceof Error ? error.message : 'Something went wrong.')
          router.refresh()
        } finally {
          setPending(false)
        }
      }}
    >
      Join the waitlist
    </Button>
  )
}
