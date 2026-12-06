"use client"
import { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { ChevronLeft, ChevronRight, UserPlus } from 'lucide-react'
import { Avatar } from '@/components/avatar'
import { HUB_ICON, HUB_ROW, HubBlock, HubItem, SubHeader } from '@/components/hub-rows'
import { familyBackTarget, resolveFamilyAnchor, settleFamilyView, type FamilyView } from '@/lib/family-hub'
import { ME_COPY, ME_TABS_COPY } from '@/lib/format'

export interface FamilyKid { id: string; name: string; photoUrl: string | null; level: string | null; detail: React.ReactNode }

const BACK = 'flex h-11 w-9 shrink-0 items-center justify-center text-clay-600 hover:text-clay-700'

export function FamilyHub({ kids, add, welcome, returnTo }: { kids: FamilyKid[]; add: React.ReactNode; welcome: boolean; returnTo: string | null }) {
  const router = useRouter()
  const [chosen, setChosen] = useState<FamilyView>({ kind: 'index' })
  const pushed = useRef(false)
  const directAdd = useRef(false)
  const ids = kids.map((k) => k.id)
  const managed = useRef(ids)
  useEffect(() => { managed.current = ids })
  const view = settleFamilyView(chosen, ids)

  useEffect(() => {
    const land = () => {
      if (!window.location.hash) return
      const landed = resolveFamilyAnchor(window.location.hash, managed.current)
      window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search)
      directAdd.current = landed.kind === 'add'
      if (landed.kind !== 'index') setChosen(landed)
    }
    land()
    const onPop = () => { pushed.current = false; directAdd.current = false; setChosen({ kind: 'index' }) }
    window.addEventListener('popstate', onPop)
    window.addEventListener('hashchange', land)
    return () => {
      window.removeEventListener('popstate', onPop)
      window.removeEventListener('hashchange', land)
    }
  }, [])

  const open = useCallback((next: FamilyView) => {
    window.history.pushState({ vamoFamily: true }, '')
    pushed.current = true
    directAdd.current = false
    setChosen(next)
    window.scrollTo(0, 0)
  }, [])
  const close = useCallback(() => {
    const target = familyBackTarget({ view, pushed: pushed.current, directAdd: directAdd.current, returnTo })
    directAdd.current = false
    if (target.kind === 'route') router.push(target.href)
    else if (target.kind === 'history') window.history.back()
    else setChosen({ kind: 'index' })
  }, [view, returnTo, router])

  const kid = view.kind === 'child' ? kids.find((k) => k.id === view.id) : null
  if (view.kind !== 'index') {
    const title = kid ? kid.name : ME_COPY.addChild
    return (
      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <button type="button" aria-label={ME_COPY.family} data-log="family.back" onClick={close} className={BACK}><ChevronLeft className="h-6 w-6" aria-hidden /></button>
          <h1 className="px-1 text-[clamp(1.5rem,3.4vw,2.15rem)] font-[760] leading-[1.12] tracking-[-0.045em]">{title}</h1>
        </div>
        {kid ? kid.detail : add}
      </div>
    )
  }
  return (
    <div className="space-y-3">
      <SubHeader href="/me" back={ME_TABS_COPY.me} title={ME_COPY.family} />
      {welcome && <p className="rounded-xl bg-green-50 p-4 text-sm text-green-900">You’re in. Add your juniors so you can book for them.</p>}
      {kids.length > 0 && (
        <HubBlock label={ME_COPY.family}>
          {kids.map((k) => (
            <HubItem key={k.id}>
              <button type="button" data-log="family.open" onClick={() => open({ kind: 'child', id: k.id })} className={`${HUB_ROW} font-normal`}>
                <Avatar name={k.name} photoUrl={k.photoUrl} size={36} shape="square" />
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-semibold leading-[1.3]">{k.name}</span>
                  {k.level && <span className="block truncate text-[13px] text-[#66676c]">{k.level}</span>}
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-[#a8a9ae]" aria-hidden />
              </button>
            </HubItem>
          ))}
        </HubBlock>
      )}
      <HubBlock>
        <HubItem>
          <button type="button" data-log="family.add" onClick={() => open({ kind: 'add' })} className={HUB_ROW}>
            <UserPlus className={HUB_ICON} aria-hidden />
            <span className="min-w-0 flex-1">{ME_COPY.addChild}</span>
            <ChevronRight className="h-4 w-4 shrink-0 text-[#a8a9ae]" aria-hidden />
          </button>
        </HubItem>
      </HubBlock>
    </div>
  )
}
