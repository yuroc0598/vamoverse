import { PROGRESS_COPY as C, SKILLS } from '@/lib/format'
import type { ProgressAxis } from '@/api/types.gen'

const R = 100
const LABEL_R = 132

function point(index: number, radius: number): [number, number] {
  const angle = ((-90 + index * 45) * Math.PI) / 180
  return [Math.cos(angle) * radius, Math.sin(angle) * radius]
}

const fmt = (n: number) => String(Math.round(n * 10) / 10)

export function ProgressChart({ axes, unit = 'lesson' }: { axes: ProgressAxis[]; unit?: 'lesson' | 'session' }) {
  const bySkill = new Map(axes.map((a) => [a.skill, a]))
  const corners = SKILLS.map((skill) => bySkill.get(skill) ?? null)
  const rings = [1, 2, 3, 4, 5].map((level) => SKILLS.map((_, i) => point(i, (R * level) / 5).map(fmt).join(',')).join(' '))
  const shape = corners.map((axis, i) => point(i, (R * (axis?.tier ?? 0)) / 5).map(fmt).join(',')).join(' ')
  return (
    <svg viewBox="-172 -168 344 344" role="img" aria-label={C.title} data-log="progress.chart" className="mx-auto w-full max-w-[400px]">
      {rings.map((points, i) => (
        <polygon key={i} points={points} fill="none" stroke="#6F9986" strokeWidth="1" />
      ))}
      {SKILLS.map((_, i) => {
        const [x, y] = point(i, R)
        return <line key={i} x1="0" y1="0" x2={fmt(x)} y2={fmt(y)} stroke="#6F9986" strokeWidth="1" />
      })}
      {[1, 2, 3, 4, 5].map((level) => (
        <text key={level} x="6" y={fmt((-R * level) / 5 + 4)} fontSize="10" fill="#646B6F">{level}</text>
      ))}
      <polygon points={shape} fill="#6F9986" fillOpacity="0.2" stroke="#6F9986" strokeWidth="2" strokeLinejoin="round" />
      {corners.map((axis, i) => {
        if (axis?.tier == null) return null
        const [x, y] = point(i, (R * axis.tier) / 5)
        return <circle key={axis.skill} cx={fmt(x)} cy={fmt(y)} r="3" fill="#24473B" />
      })}
      {corners.map((axis, i) => {
        const [x, y] = point(i, LABEL_R)
        return (
          <g key={SKILLS[i]} data-skill={SKILLS[i]}>
            <text x={fmt(x)} y={fmt(y)} textAnchor="middle" fontSize="13" fontWeight="600" fill="#1D2124">
              {axis?.label ?? ''}
              {axis?.tier != null && <tspan fill="#54786A">{` ${axis.tier}`}</tspan>}
            </text>
            <text x={fmt(x)} y={fmt(y + 15)} textAnchor="middle" fontSize="11" fill="#646B6F">{axis ? `${axis.lessons} ${unit}${axis.lessons === 1 ? '' : 's'}` : ''}</text>
          </g>
        )
      })}
    </svg>
  )
}
