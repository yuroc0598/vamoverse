"use client"
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Sheet } from '@/components/sheet'
import { send } from '@/lib/client/actions'
import { setProgressLevel } from '@/api/sdk.gen'
import { firstNameOf, PROGRESS_COPY, SKILLS, type Skill } from '@/lib/format'
import type { ProgressAxis } from '@/api/types.gen'
import { cn } from '@/lib/utils'

export function ProgressEditSheet({ playerId, playerName, axes }: { playerId: string; playerName: string; axes: ProgressAxis[] }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [tiers, setTiers] = useState<Record<string, number | null>>(() => Object.fromEntries(axes.map((a) => [a.skill, a.tier])))
  const [saving, setSaving] = useState<string | null>(null)

  async function save(skill: Skill, tier: number) {
    if (saving) return
    setSaving(skill)
    setTiers((prev) => ({ ...prev, [skill]: tier }))
    try {
      await send(setProgressLevel, { path: { playerId, skill }, body: { tier } })
      router.refresh()
    } catch (error) {
      setTiers((prev) => ({ ...prev, [skill]: axes.find((a) => a.skill === skill)?.tier ?? null }))
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
    } finally {
      setSaving(null)
    }
  }

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} data-log="person.progressEdit"
        className="inline-flex min-h-9 items-center rounded-full bg-white px-4 text-sm font-semibold text-[#24473B]">Edit</button>
      <Sheet title={`Levels · ${firstNameOf(playerName)}`} open={open} onClose={() => setOpen(false)}>
        <ul className="space-y-1">
          {SKILLS.map((skill) => {
            const tier = tiers[skill] ?? null
            return (
              <li key={skill} className="flex min-h-[60px] items-center gap-3 border-b border-[#ECEEEE] py-2 last:border-b-0">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[16px] text-[#1D2124]">{PROGRESS_COPY.skills[skill]}</span>
                  <span className="block truncate text-[13px] text-[#646B6F]">{tier === null ? PROGRESS_COPY.noLevel : PROGRESS_COPY.tiers[tier - 1]}</span>
                </span>
                <span className="flex shrink-0 gap-1" role="group" aria-label={PROGRESS_COPY.skills[skill]}>
                  {[1, 2, 3, 4, 5].map((n) => (
                    <button key={n} type="button" aria-label={`${PROGRESS_COPY.skills[skill]} ${n}`} aria-pressed={tier === n} disabled={saving !== null}
                      onClick={() => save(skill, n)}
                      className={cn('flex h-9 w-9 items-center justify-center rounded-full text-[15px] font-semibold disabled:opacity-50',
                        tier === n ? 'bg-emerald-pearl-emerald-green text-white' : 'border border-[#E4E8E6] bg-white text-[#1D2124]')}>
                      {n}
                    </button>
                  ))}
                </span>
              </li>
            )
          })}
        </ul>
      </Sheet>
    </>
  )
}
