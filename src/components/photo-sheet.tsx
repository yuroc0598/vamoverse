"use client"
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { useRouter } from 'next/navigation'
import { Camera } from 'lucide-react'
import { toast } from 'sonner'
import { Avatar } from '@/components/avatar'
import { Sheet } from '@/components/sheet'
import { send } from '@/lib/client/actions'
import { getAccount, removeMyPhoto, removePlayerPhoto, setMyPhoto, setPlayerPhoto } from '@/api/sdk.gen'
import { ask } from '@/lib/client/ask'
import { choose } from '@/lib/client/choose'
import { classifyWrite } from '@/lib/client/autosave-failure'
import { PHOTO_SHEET_COPY as C, PROFILE_COPY } from '@/lib/format'
import { photoFileProblem } from '@/lib/photo-file'
import { createPhotoWrite } from '@/lib/photo-write'
import { PROFILE_FIELD_COPY } from '@/lib/profile-fields'

const rowClass = 'flex min-h-11 w-full cursor-pointer items-center px-4 py-3 text-left text-sm font-medium hover:bg-gray-50'

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}

export function PhotoButton({ name, photoUrl, playerId, size = 64, shape = 'round' }: { name: string; photoUrl: string | null; playerId: string; size?: number; shape?: 'round' | 'square' }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [pending, setPending] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  const first = name.trim().split(/\s+/)[0] || name
  const title = C.kid.replace('{name}', first)

  async function upload(file: File | undefined) {
    if (!file) return
    const problem = photoFileProblem(file)
    if (problem) return toast.error(problem)
    setPending(true)
    try {
      await send(setPlayerPhoto, { path: { playerId }, body: { image: await readAsDataUrl(file) } })
      setOpen(false)
      toast.success(C.saved)
      router.refresh()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
    } finally {
      setPending(false)
    }
  }

  async function remove() {
    if (!(await ask(C.removeKid.replace('{name}', first), C.remove, undefined, 'danger'))) return
    setPending(true)
    try {
      await send(removePlayerPhoto, { path: { playerId } })
      setOpen(false)
      toast.success(C.removed)
      router.refresh()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
    } finally {
      setPending(false)
    }
  }

  const fileInput = (capture: boolean) => (
    <input type="file" accept="image/*" {...(capture ? { capture: 'user' as const } : {})} className="sr-only" disabled={pending}
      onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = '' }} />
  )

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-label={title} data-log="family.photo"
        className={shape === 'square' ? 'relative shrink-0' : 'relative shrink-0 rounded-full'} style={{ width: size, height: size }}>
        <Avatar name={name} photoUrl={photoUrl} size={size} shape={shape} />
        <span className="absolute -bottom-0.5 -right-0.5 flex h-6 w-6 items-center justify-center rounded-full border border-emerald-pearl-line bg-white text-emerald-pearl-fir" aria-hidden>
          <Camera className="h-3 w-3" />
        </span>
      </button>
      <Sheet title={title} open={open} onClose={close}>
        <p className="-mt-2 mb-3 text-sm text-muted-foreground">{C.kidSeenBy.replace('{name}', first)}</p>
        <div className="mb-4 flex justify-center"><Avatar name={name} photoUrl={photoUrl} size={96} /></div>
        <ul className="divide-y overflow-hidden rounded-2xl border">
          <li><label className={rowClass} data-log="photo.take">{C.take}{fileInput(true)}</label></li>
          <li><label className={rowClass} data-log="photo.choose">{C.choose}{fileInput(false)}</label></li>
          {photoUrl && <li><button type="button" className={`${rowClass} text-red-700`} disabled={pending} onClick={remove} data-log="photo.remove">{C.remove}</button></li>}
        </ul>
        {pending && <p className="mt-3 text-center text-sm text-muted-foreground">{C.saving}</p>}
      </Sheet>
    </>
  )
}

export function AccountPhoto({ name, photoUrl, boundary }: { name: string; photoUrl: string | null; boundary: string | null }) {
  const router = useRouter()
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  const [flow] = useState(() => createPhotoWrite({
    set: async (image) => { await send(setMyPhoto, { body: { image }, ...(boundary ? { headers: { 'X-Page-Session': boundary } } : {}) }); router.refresh() },
    remove: async () => { await send(removeMyPhoto, { ...(boundary ? { headers: { 'X-Page-Session': boundary } } : {}) }); router.refresh() },
    read: async () => (await send(getAccount, { ...(boundary ? { headers: { 'X-Page-Session': boundary } } : {}) })).photoUrl ?? null,
  }, photoUrl, { saved: C.saved, removed: C.removed, failed: PROFILE_FIELD_COPY.failed }, classifyWrite))
  const view = useSyncExternalStore(flow.subscribe, flow.view, flow.view)
  useEffect(() => { flow.rebase(photoUrl) }, [flow, photoUrl])
  const shown = view.photoUrl
  const locked = view.locked || view.status === 'pending'

  async function upload(file: File | undefined) {
    if (!file) return
    setError(null)
    const problem = photoFileProblem(file)
    if (problem) return setError(problem)
    await flow.set(await readAsDataUrl(file))
    setOpen(false)
  }

  async function remove() {
    const confirmed = (await choose(C.removeMineBody, { remove: C.remove, cancel: C.cancel }, ['remove', 'cancel'], C.removeMine, { tones: { remove: 'danger' } })) === 'remove'
    if (!confirmed) return
    setError(null)
    await flow.remove()
    setOpen(false)
  }

  const fileInput = (capture: boolean) => (
    <input type="file" accept="image/*" {...(capture ? { capture: 'user' as const } : {})} className="sr-only" disabled={locked} aria-label={PROFILE_COPY.photo}
      onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = '' }} />
  )

  if (!boundary) {
    return (
      <div className="flex flex-col items-center gap-1 py-2" data-log="me.photo">
        <Avatar name={name} photoUrl={photoUrl} size={96} />
      </div>
    )
  }

  return (
    <div className="flex flex-col items-center gap-1 py-2">
      <button type="button" onClick={() => setOpen(true)} aria-label={C.mine} data-log="me.photo" disabled={locked}
        className="relative cursor-pointer rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-clay-500" style={{ width: 96, height: 96 }}>
        <Avatar name={name} photoUrl={shown} size={96} />
        <span className="absolute -bottom-1 -right-1 flex h-7 w-7 items-center justify-center rounded-full border border-emerald-pearl-line bg-white text-emerald-pearl-fir" aria-hidden><Camera className="h-3.5 w-3.5" /></span>
      </button>
      {view.status === 'saved' && view.message && <p className="text-xs text-muted-foreground" role="status">{view.message}</p>}
      <Sheet title={C.mine} open={open} onClose={close}>
        <div className="mb-4 flex justify-center"><Avatar name={name} photoUrl={shown} size={96} /></div>
        {error && <p role="alert" className="mb-3 text-sm text-red-700">{error}</p>}
        {view.status === 'unconfirmed' && (
          <div className="mb-3 flex items-center gap-2">
            <p className="text-sm text-red-700" role="alert">{view.message}</p>
            <button type="button" className="min-h-11 px-2 text-sm font-medium text-court-500 underline" onClick={() => void flow.check()} data-log="photo.check">{PROFILE_FIELD_COPY.checkAgain}</button>
          </div>
        )}
        {view.status === 'error' && <p role="alert" className="mb-3 text-sm text-red-700">{view.message}</p>}
        <ul className="divide-y overflow-hidden rounded-2xl border">
          <li><label className={rowClass} data-log="photo.take">{C.take}{fileInput(true)}</label></li>
          <li><label className={rowClass} data-log="photo.choose">{C.choose}{fileInput(false)}</label></li>
          {shown && <li><button type="button" className={`${rowClass} text-red-700`} disabled={locked} onClick={remove} data-log="photo.remove">{C.remove}</button></li>}
          <li><button type="button" className={rowClass} onClick={close} data-log="photo.cancel">{C.cancel}</button></li>
        </ul>
        {locked && <p className="mt-3 text-center text-sm text-muted-foreground">{C.saving}</p>}
      </Sheet>
    </div>
  )
}
