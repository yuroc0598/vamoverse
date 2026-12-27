import type { ComponentType } from 'react'
import Link from 'next/link'
import { ArrowUpRight, Check, ChevronRight, Clock, CreditCard, MapPin, Tent, Trophy, User, Users } from 'lucide-react'
import { BallGlyph, RacketGlyph } from '@/components/session-kind-icon'
import { Avatar } from '@/components/avatar'
import { nameList } from '@/lib/format'
import { dayText, rangePart, startText } from '@/lib/move-format'

export const EVENT_CARD_COLORS: Record<string, { bg: string; dark: string }> = {
  private: { bg: '#E7F0FB', dark: '#1F5FA8' },
  group: { bg: '#F0EAFA', dark: '#6B3FA0' },
  semi_private: { bg: '#F0EAFA', dark: '#6B3FA0' },
  hitting: { bg: '#FBF1DA', dark: '#8A5A00' },
  camp: { bg: '#DFF3F2', dark: '#0B6E73' },
  tournament: { bg: '#F7E8F6', dark: '#93348F' },
}

export const EVENT_KIND_ICONS: Record<string, ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' | 'false' }>> = {
  private: RacketGlyph,
  group: Users,
  semi_private: Users,
  hitting: BallGlyph,
  camp: Tent,
  tournament: Trophy,
}

export function lengthText(startsAt: string, endsAt: string): string {
  const minutes = Math.round((new Date(endsAt).getTime() - new Date(startsAt).getTime()) / 60000)
  if (minutes >= 120 && minutes % 60 === 0) return `${minutes / 60} hr`
  return `${minutes} min`
}

function CourtLines({ color }: { color: string }) {
  return (
    <svg aria-hidden viewBox="0 0 100 140" className="pointer-events-none absolute -right-4 -top-6 h-40 w-28" style={{ transform: 'rotate(32deg)', opacity: 0.085 }}>
      <g fill="none" stroke={color} strokeWidth="2">
        <rect x="10" y="5" width="80" height="130" />
        <line x1="10" y1="70" x2="90" y2="70" />
        <line x1="10" y1="35" x2="90" y2="35" />
        <line x1="10" y1="105" x2="90" y2="105" />
        <line x1="50" y1="35" x2="50" y2="105" />
      </g>
    </svg>
  )
}

export function clashOf(value: unknown): string | null {
  if (typeof value !== 'object' || value === null) return null
  const clash = (value as Record<string, unknown>).clash
  return typeof clash === 'string' && clash ? clash : null
}

export function EventColorCard({ kind, startsAt, endsAt, timeZone, title, place, placeLines = [], mapHref = null, startOnly = false, clash = null }: {
  kind: string; startsAt: string; endsAt: string; timeZone: string; title: string; place: string; placeLines?: string[]; mapHref?: string | null; startOnly?: boolean; clash?: string | null
}) {
  const colors = EVENT_CARD_COLORS[kind] ?? EVENT_CARD_COLORS.private
  const Icon = EVENT_KIND_ICONS[kind] ?? User
  return (
    <section className="relative overflow-hidden rounded-[20px] p-4" style={{ backgroundColor: colors.bg }}>
      <CourtLines color={colors.dark} />
      <p className="flex items-center gap-2 text-sm font-semibold" style={{ color: colors.dark }}>
        <Icon className="h-[21px] w-[21px]" aria-hidden />
        {dayText(startsAt, timeZone)}
      </p>
      <h2 className="mt-1 text-[23px] font-bold leading-tight text-[#172327] md:text-[26px]">{title}</h2>
      <p className="mt-2 flex items-center gap-2 text-base font-semibold" style={{ color: '#1F2937' }}>
        <Clock className="h-4 w-4" aria-hidden style={{ color: colors.dark }} />
        {startOnly ? startText(startsAt, timeZone) : rangePart(startsAt, endsAt, timeZone)}
        {!startOnly && <span className="rounded-full bg-white px-2 py-0.5 text-xs font-semibold" style={{ color: colors.dark }}>{lengthText(startsAt, endsAt)}</span>}
      </p>
      {(place.trim() !== '' || placeLines.length > 0) && (
      <div className="mt-3 border-t border-black/10 pt-3">
        {place.trim() !== '' && (mapHref ? (
          <Link href={mapHref} className="relative flex items-start justify-between gap-2 text-[15px] font-medium text-[#172327] after:absolute after:inset-x-0 after:top-1/2 after:h-11 after:-translate-y-1/2 after:content-['']">
            <span className="flex items-center gap-2"><MapPin className="h-4 w-4 shrink-0" aria-hidden style={{ color: colors.dark }} />{place}</span>
            <ArrowUpRight className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          </Link>
        ) : (
          <p className="flex items-center gap-2 text-[15px] font-medium text-[#172327]"><MapPin className="h-4 w-4 shrink-0" aria-hidden style={{ color: colors.dark }} />{place}</p>
        ))}
        {placeLines.map((line, i) => <p key={i} className="text-[13px] text-[#43564E]">{line}</p>)}
      </div>
      )}
      {clash && <p className="mt-2 text-sm font-semibold text-emerald-pearl-alert-red">{clash}</p>}
    </section>
  )
}

export type PricePillTone = 'paid' | 'unpaid' | 'other'

export interface PeopleRow {
  label: string
  names: { name: string; photoUrl: string | null }[]
  href?: string | null
}

export function EventPeopleCard({ rows, priceText, pill = null, priceHref = null }: {
  rows: PeopleRow[]; priceText: string | null; pill?: { text: string; tone: PricePillTone } | null; priceHref?: string | null
}) {
  const pillStyle = pill?.tone === 'paid'
    ? { backgroundColor: '#E6F5EB', color: '#295D47', border: '1px solid transparent' }
    : pill?.tone === 'unpaid'
      ? { backgroundColor: '#FFF6DF', color: '#74500F', border: '1px dashed #AA7722' }
      : { backgroundColor: '#EFF2F4', color: '#475759', border: '1px solid transparent' }
  return (
    <section className="rounded-[15px] border bg-white" style={{ borderColor: '#E0E8E4' }}>
      {rows.map((row, i) => {
        const body = (
          <>
            <span className="flex items-center gap-3">
              <span className="flex -space-x-2">
                {row.names.map((n, i) => <Avatar key={i} name={n.name} photoUrl={n.photoUrl} size={34} />)}
              </span>
              <span>
                <span className="block text-xs" style={{ color: '#566761' }}>{row.label}</span>
                <span className="block text-[15px] font-semibold">{nameList(row.names.map((n) => n.name))}</span>
              </span>
            </span>
            {row.href && <ChevronRight className="h-3.5 w-3.5 shrink-0 text-gray-400" aria-hidden />}
          </>
        )
        const cls = `flex min-h-[54px] items-center justify-between gap-3 px-4 ${i > 0 ? 'border-t' : ''}`
        return row.href
          ? <Link key={row.label} href={row.href} className={cls} style={i > 0 ? { borderColor: '#E0E8E4' } : undefined}>{body}</Link>
          : <div key={row.label} className={cls} style={i > 0 ? { borderColor: '#E0E8E4' } : undefined}>{body}</div>
      })}
      {priceText !== null && (
      <div className={`flex min-h-[54px] items-center justify-between gap-3 px-4 ${rows.length ? 'border-t' : ''}`} style={rows.length ? { borderColor: '#E0E8E4' } : undefined}>
        <span className="flex items-center gap-3 text-[15px]">
          <span className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full" style={{ backgroundColor: '#E6F5EB' }}>
            <CreditCard className="h-4 w-4" aria-hidden style={{ color: '#295D47' }} />
          </span>
          <span>
            <span className="block text-xs" style={{ color: '#566761' }}>Price</span>
            {priceHref ? <Link href={priceHref} className="font-medium underline decoration-gray-300 underline-offset-4">{priceText}</Link> : <span className="font-medium">{priceText}</span>}
          </span>
        </span>
        {pill && (
          <span className="flex max-w-[58%] items-center gap-1 rounded-[10px] px-2 py-1 text-[12.5px] font-semibold" style={pillStyle}>
            {pill.tone === 'paid' ? <Check className="h-[15px] w-[15px] shrink-0" aria-hidden /> : pill.tone === 'unpaid' ? <Clock className="h-[15px] w-[15px] shrink-0" aria-hidden /> : null}
            {pill.text}
          </span>
        )}
      </div>
      )}
    </section>
  )
}
