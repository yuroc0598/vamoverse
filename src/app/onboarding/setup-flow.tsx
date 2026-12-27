"use client"
import { useCallback, useEffect, useState, useTransition } from 'react'
import Image from 'next/image'
import { FindStartLink } from '@/components/find/find-start-link'
import { FIND_STARTS } from '@/lib/find-start'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { keepNoticeForNextPage } from '@/lib/client/next-notice'
import { useResetOnReturn } from '@/lib/client/use-reset-on-return'
import { send } from '@/lib/client/actions'
import { ApiError } from '@/lib/api'
import { completeOnboarding, setMyPhoto, setupLater } from '@/api/sdk.gen'
import type { OnboardedKid } from '@/api/types.gen'
import { ONBOARDING_COPY as C, OFFERINGS_COPY as OC } from '@/lib/format'
import { withPlayers } from '@/lib/navigation'
import {
  campsHint, keepNextGoals, keepSetupDraft, nextRowsFor, pageOfField, readNextGoals, readSetupDraft, readSetupSave, saveSetupOnce, stepsFor, wishedPage,
  type NextRow, type SetupRoles, type SetupSave, type SetupStepKey,
} from '@/lib/setup-draft'
import { newId } from '@/lib/client/activity'
import { Avatar } from '@/components/avatar'
import { EmeraldPage } from '@/components/emerald/page'
import { EpBack, EpButton } from '@/components/emerald/controls'
import { SetupKids, type SetupKid } from './setup-kids'
import { SetupLevel, emptySetupLevel, setupLevelPayload, type SetupLevelValue } from './setup-level'
import { cn } from '@/lib/utils'

const GOALS = [C.goalTournament, C.goalTeam, C.goalFit, C.goalPeople] as const

const TITLES: Record<SetupStepKey, string> = {
  roles: C.rolesTitle, about: C.aboutTitle, kids: C.kidsTitle, goals: C.goalsTitle, next: C.nextTitle,
}

const NEXT_ROWS: Record<NextRow, readonly [title: string, hint: string, href: string]> = {
  find: [C.nextFind, C.nextFindHint, FIND_STARTS.coaches],
  camps: [C.nextCamps, C.nextCampsHint, FIND_STARTS.camps],
  players: [C.nextPlayers, C.nextPlayersHint, FIND_STARTS.players],
  tournaments: [C.nextTournaments, C.nextTournamentsHint, FIND_STARTS.tournaments],
  groups: [C.nextGroups, C.nextGroupsHint, FIND_STARTS.groups],
  finish: [OC.nextFinish, OC.nextFinishHint, '/settings/business?welcome=1'],
  share: [OC.nextShare, OC.nextShareHint, '/me/share'],
}

interface Saved { kids: OnboardedKid[]; next: string }

const rolesOf = (data: Record<string, unknown>): SetupRoles => ({
  parent: data.booksForKids === true,
  player: data.playsTennis === true,
  coach: data.offersCoaching === true,
  hitter: data.offersHitting === true,
})

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : 'Something went wrong.')

const kidWish = (kid: SetupKid) => ({
  displayName: kid.firstName, birthYear: Number(kid.birthYear), guardianConsent: true,
  level: setupLevelPayload(kid.level), interests: kid.interests,
})

export function SetupFlow({ step: asked, userId, open, childNames, defaultName, defaultCity, setupData, exitTo }: {
  step: SetupStepKey
  userId: string
  open: boolean
  childNames: string[]
  defaultName: string
  defaultCity: string
  setupData: Record<string, unknown>
  exitTo: string | null
}) {
  const router = useRouter()
  const wish = wishedPage(exitTo)
  const [roles, setRoles] = useState<SetupRoles>(() => rolesOf(setupData))
  const [adult, setAdult] = useState(open)
  const [adultError, setAdultError] = useState(false)
  const [name, setName] = useState(defaultName)
  const [city, setCity] = useState(defaultCity)
  const [photoUrl, setPhotoUrl] = useState<string | null>(null)
  const [photoData, setPhotoData] = useState<string | null>(null)
  const [level, setLevel] = useState<SetupLevelValue>(emptySetupLevel())
  const [kids, setKids] = useState<SetupKid[]>([])
  const [goals, setGoals] = useState<string[]>([])
  const [saving, setSaving] = useState(false)
  const [leaving, setLeaving] = useState(false)
  useResetOnReturn(useCallback(() => setLeaving(false), []))
  const [moving, startMoving] = useTransition()
  const [ready, setReady] = useState(false)
  const [unsure, setUnsure] = useState<SetupSave | null>(null)
  const busy = saving || moving || leaving
  const picked = Object.values(roles).filter(Boolean).length
  const steps = stepsFor(roles)
  const reachable = asked === 'roles' || asked === 'next' || (steps.includes(asked) && picked > 0 && adult)
  const step: SetupStepKey = !ready || reachable ? asked : 'roles'

  useEffect(() => {
    const draft = readSetupDraft(userId)
    if (draft) {
      setRoles(draft.roles)
      setAdult(draft.adult)
      setName(draft.name)
      setCity(draft.city)
      setLevel(draft.level)
      setKids(draft.kids)
      setGoals(draft.goals)
    }
    setUnsure(readSetupSave(userId))
    setReady(true)
  }, [userId])

  useEffect(() => { if (step === 'next') setGoals(readNextGoals(userId)) }, [step, userId])

  useEffect(() => {
    if (ready && step !== 'next') keepSetupDraft(userId, { adult, roles, name, city, level, kids, goals })
  }, [ready, step, userId, adult, roles, name, city, level, kids, goals])

  const stepUrl = (to: SetupStepKey): string => `/onboarding?step=${to}${wish ? `&next=${encodeURIComponent(wish)}` : ''}`

  const show = (to: SetupStepKey) => startMoving(() => router.push(stepUrl(to)))

  const leave = (kidIds: string[], elsewhere: string) => {
    keepNextGoals(userId, goals)
    keepSetupDraft(userId, null)
    setLeaving(true)
    window.location.replace(wish ? withPlayers(wish, kidIds) : elsewhere)
  }

  const ask = (what: SetupSave): Promise<Saved> => (what.how === 'later'
    ? send(setupLater, { body: what.body as never }, what.key)
    : send(completeOnboarding, { body: what.body as never }, what.key))

  const save = async (what: SetupSave) => {
    setSaving(true)
    const outcome = await saveSetupOnce(userId, what, ask)
    if (!outcome) return
    setSaving(false)
    setUnsure(outcome.kind === 'unsure' ? what : null)
    if (outcome.kind === 'saved') {
      if (what.how === 'later') keepNoticeForNextPage({ text: C.laterToast, kind: 'success' })
      if (photoData) await send(setMyPhoto, { body: { image: photoData } }).catch((error: unknown) => { keepNoticeForNextPage({ text: messageOf(error), kind: 'error' }) })
      leave(outcome.done.kids.map((k) => k.id), what.how === 'later' ? '/today' : outcome.done.next === 'business' ? '/settings/business?welcome=1' : stepUrl('next'))
      return
    }
    const { error } = outcome
    if (outcome.kind === 'refused' && error instanceof ApiError && error.reason === 'already_onboarded') {
      leave([], stepUrl('next'))
      return
    }
    toast.error(messageOf(error))
    const at = outcome.kind === 'refused' && error instanceof ApiError ? (error.reason === 'junior_duplicate_name' ? 'kids' : pageOfField(error.details.field)) : null
    if (at && at !== step && steps.includes(at)) show(at)
  }

  const cont = async () => {
    if (busy) return
    if (step === 'roles' && !adult) { setAdultError(true); return }
    if (step === 'kids' && kids.some((k) => !k.manage)) { toast.error(C.manageAll); return }
    const following = steps[steps.indexOf(step) + 1]
    if (following) { show(following); return }
    await save({ how: 'finish', key: newId(), body: {
      displayName: name.trim() || defaultName, adult, city: city.trim() || null,
      playsTennis: roles.player, booksForKids: roles.parent, offersCoaching: roles.coach, offersHitting: roles.hitter,
      level: roles.player ? setupLevelPayload(level) : undefined,
      goals: roles.player && goals.length > 0 ? goals : undefined,
      kids: roles.parent && kids.length > 0 ? kids.map(kidWish) : undefined,
    } })
  }

  const skip = async () => {
    if (busy) return
    if (!adult) { setAdultError(true); return }
    const pickedRoles = (['parent', 'player', 'coach', 'hitter'] as const).filter((role) => roles[role])
    const agreed = roles.parent ? kids.filter((k) => k.manage) : []
    await save({ how: 'later', key: newId(), body: {
      adult, displayName: name.trim() || undefined, city: city.trim() || null,
      level: roles.player ? setupLevelPayload(level) : undefined,
      goals: roles.player && goals.length > 0 ? goals : undefined,
      roles: pickedRoles.length > 0 ? pickedRoles : undefined,
      kids: agreed.length > 0 ? agreed.map(kidWish) : undefined,
    } })
  }

  const pickPhoto = async (file: File | undefined) => {
    if (!file) return
    const data = await new Promise<string | null>((resolve) => {
      const reader = new FileReader()
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null)
      reader.onerror = () => resolve(null)
      reader.readAsDataURL(file)
    })
    if (!data) { toast.error('Something went wrong.'); return }
    if (!open) { setPhotoData(data); return }
    try {
      const result = await send(setMyPhoto, { body: { image: data } })
      setPhotoUrl(result.photoUrl)
    } catch (error) {
      toast.error(messageOf(error))
    }
  }

  const before = steps[steps.indexOf(step) - 1]
  const back = before ? <EpBack href={stepUrl(before)} label="Back" /> : null
  const showContinue = step === 'roles' ? picked > 0 : step === 'kids' ? kids.length > 0 || childNames.length > 0 : step === 'goals' ? goals.length > 0 : true
  const foot = step === 'next' ? null : (
    <div className="border-t border-emerald-pearl-line px-4 py-3">
      <div className="flex gap-2">
        {showContinue ? (
          <EpButton variant="primary" disabled={busy} aria-busy={busy || undefined} data-log="setup.continue" onClick={() => void cont()} className="flex-1">{C.continue}</EpButton>
        ) : null}
        <EpButton variant="secondary" disabled={busy} data-log="setup.skip" onClick={() => void skip()} className="flex-1">{C.skip}</EpButton>
      </div>
    </div>
  )

  if (unsure && step !== 'next') {
    return (
      <EmeraldPage title={TITLES[step]} footer={(
        <div className="border-t border-emerald-pearl-line px-4 py-3">
          <div className="flex gap-2">
            <EpButton variant="primary" disabled={saving} aria-busy={saving || undefined} data-log="setup.sendAgain" onClick={() => void save(unsure)} className="flex-1">{C.sendAgain}</EpButton>
          </div>
        </div>
      )}>
        <p role="status" className="text-[15px] text-[#61686B]">{C.unsure}</p>
      </EmeraldPage>
    )
  }

  return (
    <EmeraldPage title={TITLES[step]} back={back} footer={foot}>
      {step === 'roles' && (
        <div className="space-y-4">
          <div>
            <h2 className="text-[19px] font-bold text-[#1D2124]">{C.bringTitle}</h2>
            <p className="text-[15px] text-[#61686B]">{C.bringHint}</p>
          </div>
          <div className="space-y-2 rounded-[16px] bg-white p-3">
            {([
              ['parent', C.roleParent], ['player', C.rolePlayer], ['coach', C.roleCoach], ['hitter', C.roleHitter],
            ] as const).map(([key, label]) => (
              <label key={key} className="flex min-h-11 cursor-pointer items-center gap-3 text-[17px] text-[#1D2124]">
                <input type="checkbox" checked={roles[key]} onChange={(e) => setRoles({ ...roles, [key]: e.target.checked })}
                  className="h-5 w-5 shrink-0 accent-[#426D57]" />
                {label}
              </label>
            ))}
          </div>
          <div className="space-y-1 rounded-[16px] bg-white p-3">
            <label className="flex min-h-11 cursor-pointer items-center gap-3 text-[17px] text-[#1D2124]">
              <input type="checkbox" checked={adult} onChange={(e) => { setAdultError(false); setAdult(e.target.checked) }}
                className="h-5 w-5 shrink-0 accent-[#426D57]" />
              {C.adult}
            </label>
            <p className="pl-8 text-[13px] text-[#61686B]">{C.adultHint}</p>
            {adultError && <p role="alert" className="pl-8 text-[13px] font-medium text-red-600">{C.adultError}</p>}
          </div>
          <p className="text-[13px] text-[#61686B]">{C.textUpdates}</p>
        </div>
      )}
      {step === 'about' && (
        <div className="space-y-4">
          <div className="flex items-center gap-3 rounded-[16px] bg-white p-3">
            {photoData
              ? <Image src={photoData} alt="" width={56} height={56} unoptimized className="h-14 w-14 shrink-0 rounded-full object-cover" />
              : <Avatar name={name || defaultName} photoUrl={photoUrl} size={56} />}
            <label className="inline-flex min-h-11 cursor-pointer items-center rounded-full border border-[#CCDCD3] bg-white px-4 text-[15px] font-semibold text-[#1D2124]">
              {C.photoLabel}
              <input type="file" accept="image/jpeg,image/png,image/webp,image/avif" className="sr-only"
                onChange={(e) => void pickPhoto(e.target.files?.[0])} />
            </label>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="setup-name" className="text-sm font-medium">{C.nameLabel}</label>
            <input id="setup-name" value={name} autoComplete="name"
              onChange={(e) => setName(e.target.value)}
              className="flex h-11 w-full rounded-xl border border-input bg-background px-4 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-clay-500 sm:text-sm" />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="setup-city" className="text-sm font-medium">{C.cityLabel}</label>
            <input id="setup-city" value={city} autoComplete="address-level2"
              onChange={(e) => setCity(e.target.value)}
              className="flex h-11 w-full rounded-xl border border-input bg-background px-4 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-clay-500 sm:text-sm" />
          </div>
          {roles.player && (
            <div className="space-y-2">
              <h3 className="text-[17px] font-bold text-[#1D2124]">{C.levelTitle}</h3>
              <SetupLevel value={level} onChange={setLevel} />
            </div>
          )}
        </div>
      )}
      {step === 'kids' && <SetupKids kids={kids} family={childNames} onChange={setKids} />}
      {step === 'goals' && (
        <div className="space-y-4">
          <p className="text-[15px] text-[#61686B]">{C.goalsHint}</p>
          <div className="flex flex-wrap gap-2">
            {GOALS.map((goal) => {
              const pickedGoal = goals.includes(goal)
              return (
                <button key={goal} type="button" aria-pressed={pickedGoal} data-log="setup.goal"
                  onClick={() => setGoals(pickedGoal ? goals.filter((g) => g !== goal) : [...goals, goal])}
                  className={cn('inline-flex min-h-11 items-center rounded-full border px-4 text-[15px] font-semibold',
                    pickedGoal ? 'border-[#426D57] bg-[#426D57] text-white' : 'border-[#CCDCD3] bg-white text-[#1D2124]')}>
                  {goal}
                </button>
              )
            })}
          </div>
        </div>
      )}
      {step === 'next' && (
        <div className="space-y-2">
          {[...nextRowsFor(roles, goals).map((row) => [row, ...NEXT_ROWS[row]] as const), ['chat', C.nextChat, null, '/messages'] as const].map(([key, title, hint, href]) => (
            <FindStartLink key={key} href={href} data-log={`setup.next.${key}`}
              className="flex min-h-[56px] items-center gap-3 rounded-[16px] bg-white px-4 py-2">
              <span className="min-w-0 flex-1">
                <span className="block text-[17px] font-semibold text-[#1D2124]">{title}</span>
                {hint ? <span className="block text-[13px] text-[#61686B]">{key === 'camps' ? campsHint(childNames) : hint}</span> : null}
              </span>
            </FindStartLink>
          ))}
        </div>
      )}
    </EmeraldPage>
  )
}
