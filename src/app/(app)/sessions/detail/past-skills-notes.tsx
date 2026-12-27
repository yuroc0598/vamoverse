"use client"
import { useEffect, useRef, useState } from 'react'
import { EP } from '@/components/emerald/styles'
import { useAction } from '@/lib/client/actions'
import { setLessonLevel, setLessonNote, setLessonSkills, setSessionSkills } from '@/api/sdk.gen'
import { PROGRESS_COPY, SESSIONS_COPY as C, SKILLS, type Skill } from '@/lib/format'
import { cn } from '@/lib/utils'

export function PastSkillsNotes({ sessionId, playerIds, shared, initialSkills, initialNote, noteMax, mayEdit, showLevels, levels }: {
  sessionId: string
  playerIds: string[]
  shared: boolean
  initialSkills: Skill[]
  initialNote: string | null
  noteMax: number | null | undefined
  mayEdit: boolean
  showLevels: boolean
  levels: { skill: Skill; tier: number | null }[]
}) {
  const [skills, setSkills] = useState<Skill[]>(initialSkills)
  const [note, setNote] = useState(initialNote ?? '')
  const [tiers, setTiers] = useState<Record<string, number | null>>(Object.fromEntries(levels.map((l) => [l.skill, l.tier])))
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])
  const skillsShared = useAction(setSessionSkills)
  const skillsOne = useAction(setLessonSkills)
  const noteOne = useAction(setLessonNote)
  const levelOne = useAction(setLessonLevel)
  const busy = skillsShared.pending || skillsOne.pending || noteOne.pending || levelOne.pending
  const toggle = async (skill: Skill) => {
    const next = skills.includes(skill) ? skills.filter((s) => s !== skill) : [...skills, skill]
    setSkills(next)
    if (shared) await skillsShared.run({ path: { sessionId }, body: { skills: next } })
    else if (playerIds[0]) await skillsOne.run({ path: { sessionId, playerId: playerIds[0] }, body: { skills: next } })
  }
  const saveNote = async (text: string) => {
    for (const playerId of playerIds) {
      const r = await noteOne.run({ path: { sessionId, playerId }, body: { note: text.trim() ? text : null } })
      if (!r) return
    }
  }
  const onNote = (text: string) => {
    setNote(text)
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => { void saveNote(text) }, 800)
  }
  const setTier = async (skill: Skill, tier: number) => {
    if (!playerIds[0]) return
    setTiers((now) => ({ ...now, [skill]: tier }))
    await levelOne.run({ path: { sessionId, playerId: playerIds[0], skill }, body: { tier } })
  }
  return (
    <div className="space-y-3">
      <section aria-label={C.workedOn} id="worked-on" className="space-y-2 scroll-mt-4">
        <h2 className={cn('text-xs font-bold uppercase tracking-wide', EP.text.secondary)}>{C.workedOn}</h2>
        {skills.length === 0 && !mayEdit && <p className={cn('text-sm', EP.text.secondary)}>{C.noSkillsRecorded}</p>}
        <div className="flex flex-wrap gap-2">
          {(mayEdit ? SKILLS : skills).map((s) => (
            <button key={s} type="button" disabled={!mayEdit || busy} aria-pressed={skills.includes(s)} onClick={() => void toggle(s)}
              className={cn('inline-flex min-h-11 items-center rounded-[10px] border px-4 text-sm font-semibold disabled:opacity-100',
                skills.includes(s) ? 'border-transparent bg-emerald-pearl-emerald-green text-white' : 'border-emerald-pearl-jade-mint/30 bg-white text-emerald-pearl-text-on-white')}>
              {PROGRESS_COPY.skills[s]}
            </button>
          ))}
        </div>
        {showLevels && mayEdit && skills.map((s) => (
          <div key={s} className="flex items-center gap-2">
            <span className={cn('w-24 shrink-0 text-sm', EP.text.secondary)}>{PROGRESS_COPY.skills[s]}</span>
            <span className={cn('text-xs', EP.text.secondary)}>{C.level}</span>
            <span className="flex gap-1" role="group" aria-label={`${PROGRESS_COPY.skills[s]} ${C.level}`}>
              {[1, 2, 3, 4, 5].map((t) => (
                <button key={t} type="button" disabled={busy} aria-pressed={tiers[s] === t} onClick={() => void setTier(s, t)}
                  className={cn('grid h-9 w-9 place-items-center rounded-lg border text-sm font-semibold',
                    tiers[s] === t ? 'border-transparent bg-emerald-pearl-emerald-green text-white' : 'border-emerald-pearl-jade-mint/30 bg-white text-emerald-pearl-text-on-white')}>
                  {t}
                </button>
              ))}
            </span>
          </div>
        ))}
      </section>
      <section aria-label={C.notes} className="space-y-2">
        <h2 className={cn('text-xs font-bold uppercase tracking-wide', EP.text.secondary)}>{C.notes}</h2>
        {mayEdit ? (
          <>
            <textarea value={note} disabled={busy} maxLength={noteMax ?? undefined} rows={3} placeholder={C.addNote} aria-label={C.addNote}
              onChange={(e) => onNote(e.target.value)}
              className="min-h-11 w-full rounded-xl border border-emerald-pearl-jade-mint/30 bg-white p-3 text-[0.95rem] text-emerald-pearl-text-on-white placeholder:text-emerald-pearl-readable" />
            <p className={cn('text-sm', EP.text.secondary)}>{C.notesAutosave}</p>
            <p className={cn('text-sm', EP.text.secondary)}>{C.noteReaders}</p>
          </>
        ) : note ? (
          <p className={cn('text-[0.95rem]', EP.text.title)}>{note}</p>
        ) : (
          <p className={cn('text-sm', EP.text.secondary)}>{C.noNotesRecorded}</p>
        )}
      </section>
    </div>
  )
}
