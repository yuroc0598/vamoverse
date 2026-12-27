'use client'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { familyBackLabel, familyBackTarget, resolveFamilyAnchor, settleFamilyView, type FamilyView } from '@/lib/family-hub'
import { ME_COPY, PARENTAL_CONTROLS_COPY as C, SETTINGS_PAGE_COPY } from '@/lib/format'
import { AddChildForm } from './add-child-form'
import { JuniorLevelForm } from './junior-level-form'
import { KidEditor } from './kid-editor'
import { birthYears, kidFirstNameOf, kidRowText, type Junior } from './kid-values'
import { ParentalCard, ParentalHeader, ParentalWrap } from './parental-chrome'
import { ParentalList } from './parental-list'

export function FamilyHub({ kids, next, welcome, returnTo }: { kids: Junior[]; next: string | null; welcome: boolean; returnTo: string | null }) {
  const router = useRouter()
  const [years] = useState<number[]>(() => birthYears())
  const [chosen, setChosen] = useState<FamilyView>({ kind: 'index' })
  const pushed = useRef(false)
  const directAdd = useRef(false)
  const [origin, setOrigin] = useState({ pushed: false, directAdd: false })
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
      setOrigin({ pushed: pushed.current, directAdd: directAdd.current })
      if (landed.kind !== 'index') setChosen(landed)
    }
    land()
    const onPop = () => { pushed.current = false; directAdd.current = false; setOrigin({ pushed: false, directAdd: false }); setChosen({ kind: 'index' }) }
    window.addEventListener('popstate', onPop)
    window.addEventListener('hashchange', land)
    return () => {
      window.removeEventListener('popstate', onPop)
      window.removeEventListener('hashchange', land)
    }
  }, [])

  const open = useCallback((nextView: FamilyView) => {
    window.history.pushState({ vamoFamily: true }, '')
    pushed.current = true
    directAdd.current = false
    setOrigin({ pushed: true, directAdd: false })
    setChosen(nextView)
    window.scrollTo(0, 0)
  }, [])
  const close = useCallback(() => {
    const target = familyBackTarget({ view, pushed: pushed.current, directAdd: directAdd.current, returnTo })
    directAdd.current = false
    setOrigin((was) => ({ ...was, directAdd: false }))
    if (target.kind === 'route') router.push(target.href)
    else if (target.kind === 'history') window.history.back()
    else setChosen({ kind: 'index' })
  }, [view, returnTo, router])
  const toIndex = useCallback(() => {
    setChosen({ kind: 'index' })
    window.scrollTo(0, 0)
  }, [])

  const names = kids.map((kid) => ({ id: kid.id, displayName: kid.displayName }))
  if (view.kind === 'add') {
    const backLabel = familyBackLabel({ view, pushed: origin.pushed, directAdd: origin.directAdd, returnTo }, { profile: SETTINGS_PAGE_COPY.profile, family: C.title })
    return (
      <ParentalWrap>
        <ParentalHeader onBack={close} backLabel={backLabel} title={C.addChild} />
        <AddChildForm kids={names} years={years} next={next} onDone={toIndex} />
      </ParentalWrap>
    )
  }
  if (view.kind === 'child') {
    const kid = kids.find((found) => found.id === view.id)
    if (!kid) return null
    return (
      <ParentalWrap>
        <ParentalHeader onBack={close} backLabel={C.title} title={kidFirstNameOf(kid.displayName)} />
        <KidEditor kid={kid} siblings={names} years={years} onBack={toIndex} onRemoved={toIndex} onOpenLevel={() => open({ kind: 'level', id: kid.id })} />
      </ParentalWrap>
    )
  }
  if (view.kind === 'level') {
    const kid = kids.find((found) => found.id === view.id)
    if (!kid) return null
    const first = kidFirstNameOf(kid.displayName)
    return (
      <ParentalWrap>
        <ParentalHeader onBack={() => setChosen({ kind: 'child', id: kid.id })} backLabel={first} title={`${first}’s level`} />
        <ParentalCard>
          <p className="py-2 text-sm text-[#646B6F]">Helps coaches place this child in the right group. Everything here is optional.</p>
          <JuniorLevelForm player={kid} />
        </ParentalCard>
      </ParentalWrap>
    )
  }
  return (
    <ParentalWrap>
      <ParentalHeader backHref="/settings" backLabel={ME_COPY.settings} title={C.title} />
      {welcome && <p className="rounded-xl bg-green-50 p-4 text-sm text-green-900">{C.welcome}</p>}
      <ParentalList
        kids={kids.map((kid) => ({ id: kid.id, name: kid.displayName, sub: kidRowText(kid), photoUrl: kid.photoUrl }))}
        onOpenKid={(id) => open({ kind: 'child', id })}
        onAdd={() => open({ kind: 'add' })}
      />
    </ParentalWrap>
  )
}
