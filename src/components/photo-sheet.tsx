"use client"
import { useCallback, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Camera } from 'lucide-react'
import { toast } from 'sonner'
import { Avatar } from '@/components/avatar'
import { Sheet } from '@/components/sheet'
import { call } from '@/lib/client/api'
import { ask } from '@/lib/client/ask'
import { PHOTO_COPY, PHOTO_SHEET_COPY as C } from '@/lib/format'

const MAX_BYTES = 10 * 1024 * 1024
const rowClass = 'flex min-h-11 w-full cursor-pointer items-center px-4 py-3 text-left text-sm font-medium hover:bg-gray-50'

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}

export function PhotoButton({ name, photoUrl, playerId, size = 64, shape = 'round' }: { name: string; photoUrl: string | null; playerId?: string; size?: number; shape?: 'round' | 'square' }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [pending, setPending] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  const first = name.trim().split(/\s+/)[0] || name
  const title = playerId ? C.kid.replace('{name}', first) : C.mine

  async function upload(file: File | undefined) {
    if (!file) return
    if (!file.type.startsWith('image/')) return toast.error(PHOTO_COPY.notImage)
    if (file.size > MAX_BYTES) return toast.error(PHOTO_COPY.tooBig)
    setPending(true)
    try {
      await call('photos.set', { image: await readAsDataUrl(file), ...(playerId ? { playerId } : {}) })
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
    if (!(await ask(playerId ? C.removeKid.replace('{name}', first) : C.removeMine, C.remove))) return
    setPending(true)
    try {
      await call('photos.remove', playerId ? { playerId } : {})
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
      <button type="button" onClick={() => setOpen(true)} aria-label={title} data-log={playerId ? 'family.photo' : 'me.photo'}
        className={shape === 'square' ? 'relative shrink-0' : 'relative shrink-0 rounded-full'} style={{ width: size, height: size }}>
        <Avatar name={name} photoUrl={photoUrl} size={size} shape={shape} />
        <span className="absolute -bottom-0.5 -right-0.5 flex h-6 w-6 items-center justify-center rounded-full border-2 border-white bg-gray-900 text-white" aria-hidden>
          <Camera className="h-3 w-3" />
        </span>
      </button>
      <Sheet title={title} open={open} onClose={close}>
        {playerId && <p className="-mt-2 mb-3 text-sm text-muted-foreground">{C.kidSeenBy.replace('{name}', first)}</p>}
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
