"use client"
import { useCallback, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Camera } from 'lucide-react'
import { toast } from 'sonner'
import { Avatar } from '@/components/avatar'
import { Sheet } from '@/components/sheet'
import { call } from '@/lib/client/api'
import { ask } from '@/lib/client/ask'
import { PHOTO_SHEET_COPY as C, PROFILE_COPY } from '@/lib/format'
import { photoFileProblem } from '@/lib/photo-file'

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
      await call('photos.set', { image: await readAsDataUrl(file), playerId })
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
    if (!(await ask(C.removeKid.replace('{name}', first), C.remove))) return
    setPending(true)
    try {
      await call('photos.remove', { playerId })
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
        <span className="absolute -bottom-0.5 -right-0.5 flex h-6 w-6 items-center justify-center rounded-full border-2 border-white bg-gray-900 text-white" aria-hidden>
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

export function AccountPhoto({ name, photoUrl }: { name: string; photoUrl: string | null }) {
  const router = useRouter()
  const [pending, setPending] = useState(false)
  const [note, setNote] = useState<{ kind: 'saved' | 'error'; text: string } | null>(null)

  async function upload(file: File | undefined) {
    if (!file) return
    setNote(null)
    const problem = photoFileProblem(file)
    if (problem) return setNote({ kind: 'error', text: problem })
    setPending(true)
    try {
      await call('photos.set', { image: await readAsDataUrl(file) })
      setNote({ kind: 'saved', text: C.saved })
      router.refresh()
    } catch (error) {
      setNote({ kind: 'error', text: error instanceof Error ? error.message : 'Something went wrong.' })
    } finally {
      setPending(false)
    }
  }

  async function remove() {
    if (!(await ask(C.removeMine, C.remove))) return
    setNote(null)
    setPending(true)
    try {
      await call('photos.remove', {})
      setNote({ kind: 'saved', text: C.removed })
      router.refresh()
    } catch (error) {
      setNote({ kind: 'error', text: error instanceof Error ? error.message : 'Something went wrong.' })
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="flex flex-col items-center gap-1 py-2">
      <label className="relative cursor-pointer rounded-2xl focus-within:ring-2 focus-within:ring-clay-500" style={{ width: 96, height: 96 }} data-log="me.photo">
        <Avatar name={name} photoUrl={photoUrl} size={96} shape="square" />
        <span className="absolute -bottom-1 -right-1 flex h-7 w-7 items-center justify-center rounded-full border-2 border-white bg-gray-900 text-white" aria-hidden><Camera className="h-3.5 w-3.5" /></span>
        <input type="file" accept="image/*" className="sr-only" disabled={pending} aria-label={PROFILE_COPY.photo}
          onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = '' }} />
      </label>
      {photoUrl && <button type="button" className="min-h-11 px-2 text-sm font-medium text-red-700" disabled={pending} onClick={remove} data-log="photo.remove">{C.remove}</button>}
      {pending && <p className="text-xs text-muted-foreground" role="status">{C.saving}</p>}
      {note && <p className={note.kind === 'error' ? 'text-sm text-red-700' : 'text-xs text-muted-foreground'} role={note.kind === 'error' ? 'alert' : 'status'}>{note.text}</p>}
    </div>
  )
}
