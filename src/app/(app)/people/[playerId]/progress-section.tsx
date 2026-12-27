import { ProgressChart } from '@/app/(app)/progress/chart'
import { PROGRESS_COPY as C, SKILLS } from '@/lib/format'
import type { Progress, ProgressAxis } from '@/api/types.gen'
import { ProgressEditSheet } from './progress-edit-sheet'

function ends(axes: ProgressAxis[]): { best: ProgressAxis; weak: ProgressAxis } | null {
  const rated = SKILLS.map((skill) => axes.find((a) => a.skill === skill)).filter((a) => a?.tier != null)
  const tiers = rated.map((a) => a!.tier!)
  if (tiers.length < 2 || tiers.every((t) => t === tiers[0])) return null
  const best = rated.reduce((a, b) => (b!.tier! > a!.tier! ? b : a))!
  const weak = rated.reduce((a, b) => (b!.tier! <= a!.tier! ? b : a))!
  return { best, weak }
}

export function ProgressSection({ playerId, playerName, progress, hitter }: { playerId: string; playerName: string; progress: Progress | null; hitter: boolean }) {
  const axes = progress?.axes ?? []
  const ends_ = ends(axes)
  const rated = axes.some((a) => a.tier != null)
  return (
    <section aria-label={C.title}>
      <div className="flex items-center justify-between px-1 pb-1">
        <h2 className="text-[17px] font-[650] text-[#1D2124]">{C.title}</h2>
        {progress?.canSetLevel === true && <ProgressEditSheet playerId={playerId} playerName={playerName} axes={axes} />}
      </div>
      <div className="rounded-2xl bg-white p-4">
        {rated ? (
          <>
            {ends_ && (
              <p className="text-center text-[15px] text-[#1D2124]">
                <strong className="font-semibold">{C.strongest}</strong> <span className="whitespace-nowrap">{`${ends_.best.label} ${ends_.best.tier}`}</span> · <strong className="font-semibold">{C.needsWork}</strong> <span className="whitespace-nowrap">{`${ends_.weak.label} ${ends_.weak.tier}`}</span>
              </p>
            )}
            <div className={ends_ ? 'mt-2' : undefined}><ProgressChart axes={axes} unit={hitter ? 'session' : 'lesson'} /></div>
          </>
        ) : (
          <p className="py-4 text-center text-sm text-[#646B6F]">{hitter ? C.levelsLineSessions : C.levelsLine}</p>
        )}
      </div>
    </section>
  )
}
