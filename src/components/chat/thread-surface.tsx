"use client"
import { createContext, useContext, useEffect, useMemo, useState } from 'react'
import { BackLink } from '@/components/back-to-me'
import { ME_TABS_COPY } from '@/lib/format'
import { ALWAYS_LIVE, createSurfaceLife, tabBoundary, type SurfaceLife } from '@/lib/surface-life'

const SurfaceContext = createContext<SurfaceLife>(ALWAYS_LIVE)

export const useThreadSurface = () => useContext(SurfaceContext)

export function SurfaceView({ invalid, header, children }: { invalid: boolean; header: React.ReactNode; children: React.ReactNode }) {
  if (invalid) return <BackLink href="/messages" label={ME_TABS_COPY.chat} prefetch={false} />
  return <>{header}{children}</>
}

export function ThreadSurface({ chatBoundary, header, children }: { chatBoundary: string | null; header: React.ReactNode; children: React.ReactNode }) {
  const [invalid, setInvalid] = useState(false)
  const life = useMemo(() => createSurfaceLife(() => setInvalid(true), chatBoundary), [chatBoundary])
  useEffect(() => { tabBoundary.commit(chatBoundary) }, [chatBoundary])
  return <SurfaceContext.Provider value={life}><SurfaceView invalid={invalid} header={header}>{children}</SurfaceView></SurfaceContext.Provider>
}
