'use client'
import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Camera, ChevronRight } from 'lucide-react'
import { toast } from 'sonner'
import { Avatar } from '@/components/avatar'
import { send } from '@/lib/client/actions'
import { ask } from '@/lib/client/ask'
import { removePlayerPhoto, setPlayerPhoto } from '@/api/sdk.gen'
import { PARENTAL_CONTROLS_COPY as C, PHOTO_SHEET_COPY } from '@/lib/format'
import { photoFileProblem } from '@/lib/photo-file'

const rowClass = 'flex min-h-11 w-full cursor-pointer items-center gap-2 px-4 py-3 text-left text-[17px] font-medium hover:bg-gray-50'

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}

export function KidPhotoSheet({ kidId, first, photoUrl, coaches }: { kidId: string; first: string; photoUrl: string | null; coaches: string[] }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [pending, setPending] = useState(false)
  const title = C.photoTitle.replace('{name}', first)
  const seen = coaches.length
    ? C.photoSeenNamed.replace('{name}', first).replace('{coaches}', coaches.join(', '))
    : C.photoSeenAlone.replace('{name}', first)
  const close = useCallback(() => setOpen(false), [])
  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') close() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, close])

  async function upload(file: File | undefined) {
    if (!file) return
    const problem = photoFileProblem(file)
    if (problem) return toast.error(problem)
    setPending(true)
    try {
      await send(setPlayerPhoto, { path: { playerId: kidId }, body: { image: await readAsDataUrl(file) } })
      setOpen(false)
      toast.success(PHOTO_SHEET_COPY.saved)
      router.refresh()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
    } finally {
      setPending(false)
    }
  }

  async function remove() {
    if (!(await ask(PHOTO_SHEET_COPY.removeKid.replace('{name}', first), C.removePhoto, undefined, 'danger'))) return
    setPending(true)
    try {
      await send(removePlayerPhoto, { path: { playerId: kidId } })
      setOpen(false)
      toast.success(PHOTO_SHEET_COPY.removed)
      router.refresh()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
    } finally {
      setPending(false)
    }
  }

  const fileInput = (capture: boolean) => (
    <input type="file" accept="image/*" {...(capture ? { capture: 'user' as const } : {})} className="sr-only" disabled={pending}
      onChange={(event) => { void upload(event.target.files?.[0]); event.target.value = '' }} />
  )

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-label={title} data-log="family.photo" className="relative shrink-0" style={{ width: 96, height: 96 }}>
        <Avatar name={first} photoUrl={photoUrl} size={96} />
        <span className="absolute -bottom-0.5 -right-0.5 flex h-7 w-7 items-center justify-center rounded-full border border-emerald-pearl-line bg-white text-emerald-pearl-fir" aria-hidden>
          <Camera className="h-3.5 w-3.5" />
        </span>
      </button>
      {open && (
        <div className="fixed inset-x-0 top-0 z-50 flex h-full items-end justify-center bg-emerald-pearl-text-on-white/[0.28] sm:items-center sm:p-4 md:pl-[166px] md:pr-0"
          onClick={(event) => { if (event.target === event.currentTarget) close() }}
          onKeyDown={(event) => { if (event.key === 'Escape') close() }}>
          <div role="dialog" aria-modal="true" aria-label={title}
            className="max-h-[90%] w-full overflow-y-auto overscroll-contain rounded-t-[20px] bg-white shadow-xl sm:max-w-[480px] sm:rounded-[20px]">
            <div className="rounded-t-[20px] bg-ep-hero px-5 py-4">
              <h2 className="text-[20px] font-bold leading-[1.3] text-emerald-pearl-text-on-white">{title}</h2>
            </div>
            <div className="px-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] pt-4">
            <p className="-mt-2 mb-3 text-sm text-muted-foreground">{seen}</p>
            <div className="mb-4 flex justify-center"><Avatar name={first} photoUrl={photoUrl} size={96} /></div>
            <ul className="divide-y overflow-hidden rounded-2xl border">
              <li><label className={rowClass} data-log="photo.take">{C.takePhoto}<ChevronRight className="ml-auto h-4 w-4 text-[#B9BFC2]" aria-hidden />{fileInput(true)}</label></li>
              <li><label className={rowClass} data-log="photo.choose">{C.choosePhoto}<ChevronRight className="ml-auto h-4 w-4 text-[#B9BFC2]" aria-hidden />{fileInput(false)}</label></li>
              {photoUrl && <li><button type="button" className={`${rowClass} text-[#A3262B]`} disabled={pending} onClick={() => void remove()} data-log="photo.remove">{C.removePhoto}<ChevronRight className="ml-auto h-4 w-4" aria-hidden /></button></li>}
              <li><button type="button" className={rowClass} onClick={close}>{C.close}<ChevronRight className="ml-auto h-4 w-4 text-[#B9BFC2]" aria-hidden /></button></li>
            </ul>
            {pending && <p className="mt-3 text-center text-sm text-muted-foreground">{PHOTO_SHEET_COPY.saving}</p>}
            </div>
          </div>
        </div>
      )}
    </>
  )
}
