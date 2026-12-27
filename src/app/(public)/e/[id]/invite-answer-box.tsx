'use client'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { CampDeclineDialog, openCampDecline } from '@/components/camp-decline-dialog'
import type { DeclineInvitePreview, RegistrationDetail } from '@/api/types.gen'
import { atText, firstName } from '@/lib/move-format'
import { useState } from 'react'

export function DeclineInvite({ registrationId, timeZone }: { registrationId: string; timeZone: string }) {
  const router = useRouter()
  const [data, setData] = useState<{ preview: DeclineInvitePreview; detail: RegistrationDetail } | null>(null)
  const [opening, setOpening] = useState(false)
  if (data) {
    return (
      <CampDeclineDialog preview={data.preview} detail={data.detail} timeZone={timeZone}
        onDone={(message) => { setData(null); toast.success(message); router.refresh() }}
        onBack={() => setData(null)} />
    )
  }
  return (
    <Button variant="outline" className="w-full text-red-700" disabled={opening}
      onClick={async () => {
        setOpening(true)
        try {
          setData(await openCampDecline(registrationId))
        } catch (error) {
          toast.error(error instanceof Error ? error.message : 'Something went wrong.')
        } finally {
          setOpening(false)
        }
      }}>
      {opening ? 'Decline…' : 'Decline'}
    </Button>
  )
}

export function InviteAnswerBox({ coach, player, answerBy, timeZone, registrationId, opened = false }: {
  coach: string; player: string; answerBy: string | Date | null; timeZone: string; registrationId: string; opened?: boolean
}) {
  return (
    <div className="mb-3 rounded-xl bg-blue-50 p-3 text-sm text-blue-900">
      <p className="font-medium">{opened ? `A spot opened for ${firstName(player)}.` : `${firstName(coach)} invited ${firstName(player)}.`}{answerBy ? ` Answer by ${atText(answerBy instanceof Date ? answerBy.toISOString() : answerBy, timeZone)}.` : ''}</p>
      <div className="mt-2">
        <DeclineInvite registrationId={registrationId} timeZone={timeZone} />
      </div>
    </div>
  )
}
