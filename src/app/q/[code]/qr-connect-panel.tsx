"use client"
import { useEffect, useRef, useState } from 'react'
import { usePathname } from 'next/navigation'
import { flushSync } from 'react-dom'
import { buttonVariants, Button } from '@/components/ui/button'
import { qrAdult, qrCodeAt, qrLoginPath, qrOutcome, qrRequestsPath, qrUnavailable, type QrAdult } from '@/lib/adult-qr'
import { qrCommand } from '@/lib/client/adult-qr'
import { cn } from '@/lib/utils'

type View = { kind: 'loading' | 'unavailable' } | { kind: 'signIn'; href: string } | { kind: 'ready'; adult: QrAdult }

type Props = { valid: boolean; boundary: string | null }

export function QrConnectPanel(props: Props) {
  return <ConnectForPage key={`${usePathname()}:${props.boundary ?? ''}`} {...props} />
}

function ConnectForPage({ valid, boundary }: Props) {
  const [view, setView] = useState<View>({ kind: valid ? 'loading' : 'unavailable' })
  const [pending, setPending] = useState(false)
  const work = useRef<AbortController | null>(null)

  useEffect(() => {
    function clear() {
      work.current?.abort()
      work.current = null
      setPending(false)
      setView({ kind: 'loading' })
    }
    async function resolve() {
      clear()
      const code = valid && qrCodeAt(window.location.pathname)
      if (!code) return setView({ kind: 'unavailable' })
      if (!boundary) return setView({ kind: 'signIn', href: qrLoginPath(code) })
      const request = new AbortController()
      work.current = request
      const result = await qrCommand('qr.resolve', code, boundary, request.signal)
      if (request.signal.aborted) return
      work.current = null
      if (result.kind === 'signIn') return setView({ kind: 'signIn', href: qrLoginPath(code) })
      const adult = result.kind === 'data' ? qrAdult(result.value) : null
      setView(adult ? { kind: 'ready', adult } : { kind: 'unavailable' })
    }
    const hide = () => flushSync(clear)
    const visibility = () => document.hidden ? hide() : void resolve()
    const restore = (event: PageTransitionEvent) => { if (event.persisted) void resolve() }
    void resolve()
    document.addEventListener('visibilitychange', visibility)
    window.addEventListener('pagehide', hide)
    window.addEventListener('pageshow', restore)
    return () => {
      work.current?.abort()
      document.removeEventListener('visibilitychange', visibility)
      window.removeEventListener('pagehide', hide)
      window.removeEventListener('pageshow', restore)
    }
  }, [valid, boundary])

  async function connect() {
    if (view.kind !== 'ready' || view.adult.state !== 'none' || work.current || !boundary) return
    const code = qrCodeAt(window.location.pathname)
    if (!code) return setView({ kind: 'unavailable' })
    const request = new AbortController()
    work.current = request
    setPending(true)
    const result = await qrCommand('qr.connect', code, boundary, request.signal)
    if (request.signal.aborted) return
    work.current = null
    setPending(false)
    if (result.kind === 'signIn') return setView({ kind: 'signIn', href: qrLoginPath(code) })
    const state = result.kind === 'data' ? qrOutcome(result.value) : null
    setView(state ? { kind: 'ready', adult: { ...view.adult, state } } : { kind: 'unavailable' })
  }

  return <QrConnectContent view={view} pending={pending} onConnect={connect} />
}

export function QrConnectContent({ view, pending, onConnect }: { view: View; pending: boolean; onConnect: () => void }) {
  const adult = view.kind === 'ready' ? view.adult : null
  return (
    <div className="space-y-4">
      <h1 className="break-words text-xl font-semibold">{adult ? `Connect with ${adult.name}` : 'Connect'}</h1>
      {view.kind === 'loading' && <p role="status" className="text-muted-foreground">Loading…</p>}
      {view.kind === 'unavailable' && <p>{qrUnavailable}</p>}
      {view.kind === 'signIn' && <a className={cn(buttonVariants(), 'w-full')} href={view.href}>Sign in</a>}
      {adult && <>
        <div className="flex min-w-0 items-center gap-3">
          <QrPortrait key={adult.photoUrl ?? ''} photoUrl={adult.photoUrl} name={adult.name} />
          <span className="break-words font-semibold [overflow-wrap:anywhere]">{adult.name}</span>
        </div>
        {adult.state === 'none' && <Button type="button" className="w-full" disabled={pending} onClick={onConnect}>Connect</Button>}
        {adult.state === 'sent' && <p role="status">Request sent.</p>}
        {adult.state === 'received' && <a className={cn(buttonVariants(), 'w-full')} href={qrRequestsPath}>Requests</a>}
        {adult.state === 'connected' && <p>We’re already connected.</p>}
      </>}
    </div>
  )
}

function QrPortrait({ name, photoUrl }: { name: string; photoUrl: string | null }) {
  const [image, setImage] = useState<string | null>(null)
  useEffect(() => {
    if (!photoUrl) return
    const controller = new AbortController()
    let blobUrl: string | undefined
    void (async () => {
      try {
        const res = await fetch(photoUrl, { cache: 'no-store', redirect: 'error', credentials: 'same-origin', referrerPolicy: 'no-referrer', signal: controller.signal })
        if (!res.ok || !res.headers.get('content-type')?.startsWith('image/')) return
        const data = await res.blob()
        if (!controller.signal.aborted) setImage(blobUrl = URL.createObjectURL(data))
      } catch {}
    })()
    return () => {
      controller.abort()
      if (blobUrl) URL.revokeObjectURL(blobUrl)
    }
  }, [photoUrl])
  return (
    <span aria-hidden className="flex size-12 shrink-0 items-center justify-center rounded-full bg-gray-100 bg-cover bg-center text-sm font-semibold text-muted-foreground" style={image ? { backgroundImage: `url(${image})` } : undefined}>
      {!image && name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase()).join('')}
    </span>
  )
}
