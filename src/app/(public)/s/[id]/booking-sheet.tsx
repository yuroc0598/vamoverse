"use client"
import { useState, type ComponentProps } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Sheet } from '@/components/sheet'
import { SESSION_DETAILS_COPY } from '@/lib/format'
import { ClassBooking } from './class-booking'

export function BookingSheetOpener({ title, startOpen = false, ...booking }: ComponentProps<typeof ClassBooking> & { title: string; startOpen?: boolean }) {
  const [open, setOpen] = useState(startOpen)
  const router = useRouter()
  return (
    <>
      <Button className="w-full bg-[#406B59] text-white hover:bg-[#406B59] hover:text-white" onClick={() => setOpen(true)}>{SESSION_DETAILS_COPY.seeOptions}</Button>
      {open && (
        <Sheet title={title} open onClose={() => { setOpen(false); router.refresh() }}>
          <ClassBooking {...booking} />
        </Sheet>
      )}
    </>
  )
}
