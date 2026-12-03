"use client"
import { createContext, useContext, useMemo, useState } from 'react'
import { BackLink } from '@/components/back-to-me'
import { ME_TABS_COPY } from '@/lib/format'

const SurfaceContext = createContext<{ invalidate: () => void }>({ invalidate: () => undefined })

export const useThreadSurface = () => useContext(SurfaceContext)

export function SurfaceView({ invalid, header, children }: { invalid: boolean; header: React.ReactNode; children: React.ReactNode }) {
  if (invalid) return <BackLink href="/messages" label={ME_TABS_COPY.chat} prefetch={false} />
  return <>{header}{children}</>
}

export function ThreadSurface({ header, children }: { header: React.ReactNode; children: React.ReactNode }) {
  const [invalid, setInvalid] = useState(false)
  const value = useMemo(() => ({ invalidate: () => setInvalid(true) }), [])
  return <SurfaceContext.Provider value={value}><SurfaceView invalid={invalid} header={header}>{children}</SurfaceView></SurfaceContext.Provider>
}
