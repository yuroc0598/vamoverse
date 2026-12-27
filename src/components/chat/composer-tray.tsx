"use client"
import { useEffect, useRef, useState } from 'react'
import { Avatar } from '@/components/avatar'
import { Calendar, Check, ChevronLeft, Circle, MapPin, Plus, SquareUser } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { EpButton } from '@/components/emerald/controls'
import type { ThreadLocation } from '@/api/types.gen'
import { useRouter } from 'next/navigation'
import { send } from '@/lib/client/actions'
import { listChatContacts, listThreadLocations, sendInvites as sendInvitesOp, sendMessage } from '@/api/sdk.gen'
import type { Client } from '@/api/client'
import { client as defaultClient } from '@/api/client.gen'
import { CHAT_TRAY_COPY as T, INVITE_TO_SHEET_COPY as IC, KIND_LABELS } from '@/lib/format'
import { formatDateTime } from '@/lib/time'
import { runWhileLive } from '@/lib/surface-life'
import { useThreadSurface } from '@/components/chat/thread-surface'
import type { InviteTarget } from '@/components/chat/invite-to'
import { InviteConfirmQuestion, joinInviteNames } from '@/components/chat/invite-to'
import { cn } from '@/lib/utils'

export interface TrayPerson { playerId: string; name: string; junior?: boolean | null; payerFirstName?: string | null }
export interface TrayCourt { id: string; name: string; address: string | null; latitude: number | null; longitude: number | null }

export interface TrayContact { label: string; username: string; target: { playerId?: string | null; providerId?: string | null; userId?: string | null }; area: string | null; roleLabel: string | null; junior?: boolean }

export interface TrayPlace extends TrayCourt { detail: string; shared: boolean }

export const listThreadCourts = (options: { path: { threadId: string }; client?: Client }): Promise<{ courts: TrayCourt[] }> =>
  (options.client ?? defaultClient).get({ ...options, responseStyle: 'data', url: '/v1/threads/{threadId}/courts' }) as unknown as Promise<{ courts: TrayCourt[] }>

export function mergeTrayPlaces(shared: ThreadLocation[], courts: TrayCourt[]): TrayPlace[] {
  const sharedRows: TrayPlace[] = shared.map((s) => {
    const extra = s as unknown as { address?: string | null; session?: string | null }
    const detail = [extra.address, extra.session].filter((x): x is string => Boolean(x)).join(' · ')
      || (s.startsAt.getTime() <= Date.now() && Date.now() < s.endsAt.getTime() ? 'Now' : 'Upcoming') + ' · ' + formatDateTime(s.startsAt, s.timezone)
    return { id: s.id, name: s.title, address: extra.address ?? null, latitude: s.lat, longitude: s.lng, detail, shared: true }
  })
  const seenNames = new Set(sharedRows.map((p) => p.name))
  const rest = courts
    .filter((c) => c.latitude != null && c.longitude != null)
    .filter((c) => !seenNames.has(c.name))
    .map((c) => ({ ...c, detail: c.address ? c.address + ' · Home court' : 'Home court', shared: false }))
  return [...sharedRows, ...rest]
}

export interface SentMessage { id: string; body: string; createdAt: string | Date; mine: boolean; fromCoach: boolean; senderName: string; senderPhotoUrl: string | null }

type Panel = 'tiles' | 'invite' | 'inviteTargets' | 'inviteConfirm' | 'location' | 'contact'

export function trayInviteConfirm(picked: { name: string; payerFirstName?: string | null }[], target: InviteTarget): { names: string; classTitle: string; whenLine: string; placePrice: string | null; paysLine: string; multi: boolean } {
  const firsts = picked.map((p) => p.name.trim().split(/\s+/)[0]!)
  const payers = joinInviteNames([...new Set(picked.map((p) => p.payerFirstName ?? p.name.trim().split(/\s+/)[0]!))])
  const price = target.priceText ? (picked.length > 1 ? IC.confirmEach.replace('{price}', target.priceText) : target.priceText) : null
  return {
    names: joinInviteNames(firsts),
    classTitle: target.title,
    whenLine: target.whenText ?? target.detail,
    placePrice: [target.place ?? null, price].filter(Boolean).join(' · ') || null,
    paysLine: IC.confirmPays.replace('{name}', payers),
    multi: picked.length > 1,
  }
}

const TILE = 'flex min-h-11 min-w-11 flex-col items-center gap-1 rounded-2xl border border-emerald-pearl-jade-mint/30 bg-emerald-pearl-pure-white px-4 py-3 text-emerald-pearl-emerald-green'

function PanelHeader({ title, onBack }: { title: string; onBack: () => void }) {
  return (
    <div className="flex items-center gap-1 px-1 pb-2">
      <button type="button" onClick={onBack} aria-label="Back" className="flex min-h-11 min-w-11 items-center justify-center rounded-full text-emerald-pearl-emerald-green">
        <ChevronLeft className="h-5 w-5" aria-hidden />
      </button>
      <h2 className="flex-1 text-center text-[15px] font-semibold text-emerald-pearl-text-on-white">{title}</h2>
      <span className="min-w-11" aria-hidden />
    </div>
  )
}

function PickCircle({ on }: { on: boolean }) {
  return on
    ? <Check className="h-[22px] w-[22px] rounded-full bg-emerald-pearl-emerald-green p-1 text-white" aria-hidden />
    : <Circle className="h-[22px] w-[22px] text-emerald-pearl-readable" aria-hidden />
}

export function LocationCard({ lat, lng, label, address }: { lat: number; lng: number; label: string | null; address: string | null }) {
  const mapsHref = `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`
  return (
    <div className="rounded-xl bg-white p-2.5" data-log="chat.location.card">
      <div className="relative h-[84px] overflow-hidden rounded-[10px] bg-emerald-pearl-pearl-white" aria-hidden>
        <svg viewBox="0 0 300 84" className="absolute inset-0 h-full w-full" preserveAspectRatio="xMidYMid slice">
          <rect width="300" height="84" fill="#e9f1ec" />
          <path d="M0 30 H300 M0 58 H300 M40 0 V84 M110 0 V84 M190 0 V84 M250 0 V84" stroke="#ffffff" strokeWidth="5" />
          <path d="M0 30 H300 M0 58 H300 M40 0 V84 M110 0 V84 M190 0 V84 M250 0 V84" stroke="#cfe0d6" strokeWidth="1.5" />
          <path d="M0 70 C60 62 90 78 150 70 S260 60 300 66" stroke="#ffffff" strokeWidth="7" fill="none" />
        </svg>
        <MapPin className="absolute left-1/2 top-1/2 h-7 w-7 -translate-x-1/2 -translate-y-1/2 text-emerald-pearl-emerald-green" fill="currentColor" stroke="#ffffff" strokeWidth={1} />
      </div>
      <div className="mt-1.5 flex items-center gap-2 px-1">
        <MapPin className="h-4 w-4 shrink-0 text-emerald-pearl-emerald-green" aria-hidden />
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold text-emerald-pearl-text-on-white">{label ?? T.shareLocation}</div>
          {address ? <div className="truncate text-xs text-emerald-pearl-readable">{address}</div> : null}
        </div>
      </div>
      <a href={mapsHref} target="_blank" rel="noreferrer" className="flex min-h-11 items-center px-1 text-sm font-semibold text-emerald-pearl-emerald-green" data-log="chat.location.openMaps">{T.openInMaps}</a>
    </div>
  )
}

export function ContactCard({ name, roleLine, viewHref }: { name: string; roleLine: string | null; viewHref: string | null }) {
  return (
    <div className="relative rounded-xl bg-white p-2.5" data-log="chat.contact.card">
      <div className="flex items-center gap-3 px-1">
        <Avatar name={name} photoUrl={null} size={40} />
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold text-emerald-pearl-text-on-white">{name}</div>
          {roleLine ? <div className="truncate text-xs text-emerald-pearl-readable">{roleLine}</div> : null}
        </div>
      </div>
      {viewHref && <a href={viewHref} className="after:absolute after:inset-0 flex min-h-11 items-center px-1 text-sm font-semibold text-emerald-pearl-emerald-green" data-log="chat.contact.viewPage">{T.viewPage}</a>}
    </div>
  )
}

const contactRoleLine = (c: TrayContact): string | null => {
  const parts = [c.roleLabel?.trim(), c.area?.trim()].filter((p): p is string => Boolean(p && p.length))
  return parts.length ? parts.join(' · ') : null
}

export function TrayPlusButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} aria-label="More" data-log="chat.tray.open"
      className="flex min-h-11 min-w-11 shrink-0 items-center justify-center self-end rounded-full bg-emerald-pearl-pearl-white text-emerald-pearl-emerald-green">
      <Plus className="h-[22px] w-[22px]" aria-hidden />
    </button>
  )
}

export function ChatTray({ threadId, chatBoundary, canInvite, people, targets, hitting = false, onSent, openSignal, closeSignal = 0, initialPanel = 'tiles', peerFirst = null, coachViewer = false }: {
  threadId: string; chatBoundary: string | null; canInvite: boolean; people: TrayPerson[]; targets: InviteTarget[]; hitting?: boolean; onSent: (sent: SentMessage, card: { location?: { lat: number; lng: number; label?: string | null; address?: string | null }; contact?: { name?: string | null; roleLine?: string | null; viewHref?: string | null } } | null) => void; openSignal: number; closeSignal?: number; initialPanel?: Panel; peerFirst?: string | null; coachViewer?: boolean
}) {
  const surface = useThreadSurface()
  const router = useRouter()
  const [open, setOpen] = useState(openSignal > 0)
  const [panel, setPanel] = useState<Panel>(openSignal > 0 ? initialPanel : 'tiles')
  const [pickedPeople, setPickedPeople] = useState<Set<string>>(new Set())
  const [pickedTarget, setPickedTarget] = useState<string | null>(null)
  const [courts, setCourts] = useState<TrayCourt[] | null>(null)
  const [shared, setShared] = useState<ThreadLocation[] | null>(null)
  const [pickedCourt, setPickedCourt] = useState<TrayCourt | null>(null)
  const [contacts, setContacts] = useState<TrayContact[] | null>(null)
  const [pickedContact, setPickedContact] = useState<TrayContact | null>(null)
  const [busy, setBusy] = useState(false)

  const [pinBusy, setPinBusy] = useState(false)
  const [pinDenied, setPinDenied] = useState(false)
  const pinRequest = useRef(0)
  const selectPlace = (place: TrayCourt | null) => {
    pinRequest.current += 1
    setPinBusy(false)
    setPickedCourt(place)
  }

  const show = (next: Panel) => { setPanel(next); setOpen(true) }
  const startInvite = () => {
    if (people.length === 1) {
      setPickedPeople(new Set([people[0].playerId]))
      setPickedTarget(null)
      show('inviteTargets')
    } else {
      show('invite')
    }
  }
  const close = () => { selectPlace(null); setOpen(false); setPanel('tiles') }
  const lastSignal = useRef(0)
  const lastClose = useRef(0)
  useEffect(() => {
    if (openSignal !== lastSignal.current) {
      lastSignal.current = openSignal
      if (openSignal > 0 && !open) {
        setPanel('tiles')
        setOpen(true)
      }
    }
    if (closeSignal !== lastClose.current) {
      lastClose.current = closeSignal
      if (closeSignal > 0 && open) {
        pinRequest.current += 1
        setPinBusy(false)
        setPickedCourt(null)
        setOpen(false)
        setPanel('tiles')
      }
    }
  }, [openSignal, closeSignal, open])

  const loadCourts = () => {
    if (courts) return
    void send(listThreadCourts, { path: { threadId } }).then(
      (out) => setCourts(out.courts ?? []),
      () => setCourts([]),
    )
  }
  const requestPin = () => {
    selectPlace(null)
    setPinDenied(false)
    const request = pinRequest.current
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) { setPinDenied(true); return }
    setPinBusy(true)
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (request !== pinRequest.current) return
        setPinBusy(false)
        setPickedCourt({ id: 'pin', name: 'Your current location', address: null, latitude: pos.coords.latitude, longitude: pos.coords.longitude })
      },
      () => { if (request === pinRequest.current) { setPinBusy(false); setPinDenied(true) } },
      { timeout: 10000 },
    )
  }
  const loadShared = () => {
    if (shared !== null) return
    void send(listThreadLocations, { path: { threadId }, headers: { 'X-Page-Session': chatBoundary } }).then(
      (out) => setShared(out.locations.filter((l) => Number.isFinite(l.lat) && Number.isFinite(l.lng))),
      () => setShared([]),
    )
  }
  const loadContacts = () => {
    if (contacts) return
    void send(listChatContacts, { headers: { 'X-Page-Session': chatBoundary } }).then(
      (out) => {
        setContacts([...out.coaches, ...out.students])
      },
      () => setContacts([]),
    )
  }

  const sendLocation = async (court: TrayCourt) => {
    if (court.latitude == null || court.longitude == null || busy) return
    setBusy(true)
    const body = court.name.trim() || T.shareLocation
    try {
      const sent = await send(sendMessage, { path: { threadId }, body: { body, location: { lat: court.latitude, lng: court.longitude, label: court.name.trim() || undefined } }, headers: { 'X-Page-Session': chatBoundary } })
      onSent(sent, { location: { lat: court.latitude, lng: court.longitude, label: court.name.trim() || null, address: court.address } })
      close()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
    } finally {
      setBusy(false)
    }
  }

  const sendContact = async (contact: TrayContact) => {
    const target = contact.target.playerId ? { playerId: contact.target.playerId } : contact.target.providerId ? { providerId: contact.target.providerId } : null
    if (!target || busy) return
    setBusy(true)
    const body = contact.label.trim() || T.shareContact
    try {
      const sent = await send(sendMessage, { path: { threadId }, body: { body, contact: target }, headers: { 'X-Page-Session': chatBoundary } })
      onSent(sent, { contact: { name: contact.label, roleLine: contactRoleLine(contact), viewHref: sent.contact?.viewHref ?? null } })
      close()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
    } finally {
      setBusy(false)
    }
  }

  const sendInvites = async () => {
    const t = targets.find((x) => x.key === pickedTarget)
    if (!t || busy) return
    setBusy(true)
    const playerIds = people.map((p) => p.playerId).filter((id) => pickedPeople.has(id))
    await runWhileLive(surface.live, () => send(sendInvitesOp, { body: { playerIds, ...t.target } }), {
      onSuccess: (r) => {
        const res = r
        if (res.sent) toast.success(res.sent === 1 ? IC.sentOne : IC.sentMany.replace('{n}', String(res.sent)))
        for (const s of res.skipped ?? []) toast(IC.skipped.replace('{name}', s.name).replace('{reason}', s.reason))
        close()
        router.refresh()
      },
      onError: (error) => toast.error(error instanceof Error ? error.message : 'Something went wrong.'),
      onSettled: () => setBusy(false),
    })
  }

  const places = mergeTrayPlaces(shared ?? [], courts ?? [])
  const sendLabel = peerFirst ? T.sendTo.replace('{name}', peerFirst) : T.send
  const adults = (contacts ?? []).filter((c) => (c.target.playerId || c.target.providerId) && !c.junior)
  const soloPicked = people.filter((p) => pickedPeople.has(p.playerId))
  const solo = soloPicked.length === 1 ? soloPicked[0] : null

  if (!open) return null
  return (
        <div className="mt-2 rounded-2xl border border-emerald-pearl-jade-mint/30 bg-emerald-pearl-pure-white p-3" data-log="chat.tray">
          {panel === 'tiles' && (
            <div className="flex gap-2">
              {canInvite && people.length > 0 && (
                <button type="button" onClick={startInvite} className={cn(TILE, 'flex-1')} data-log="chat.tray.invite">
                  <Calendar className="h-6 w-6" aria-hidden /><span className="text-xs font-medium">{T.invite}</span>
                </button>
              )}
              <button type="button" onClick={() => { selectPlace(null); loadShared(); loadCourts(); show('location') }} className={cn(TILE, 'flex-1')} data-log="chat.tray.location">
                <MapPin className="h-6 w-6" aria-hidden /><span className="text-xs font-medium">{T.location}</span>
              </button>
              <button type="button" onClick={() => { loadContacts(); show('contact') }} className={cn(TILE, 'flex-1')} data-log="chat.tray.contact">
                <SquareUser className="h-6 w-6" aria-hidden /><span className="text-xs font-medium">{T.contact}</span>
              </button>
            </div>
          )}
          {panel === 'invite' && (
            <div>
              <PanelHeader title={T.invite} onBack={() => show('tiles')} />
              <ul className="max-h-[154px] overflow-y-auto">
                {people.map((p, i) => {
                  const on = pickedPeople.has(p.playerId)
                  return (
                    <li key={p.playerId}>
                      <button type="button" onClick={() => setPickedPeople((now) => { const next = new Set(now); if (next.has(p.playerId)) next.delete(p.playerId); else next.add(p.playerId); return next })}
                        className="flex min-h-11 w-full items-center gap-3 px-1 text-left" data-log="chat.tray.invite.person">
                        <Avatar name={p.name} photoUrl={null} size={32} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium text-emerald-pearl-text-on-white">{p.name}</span>
                          {(p.junior ?? (i === 0 ? false : null)) !== null && (
                            <span className="block truncate text-xs text-emerald-pearl-readable">{(p.junior ?? false) ? T.junior : T.parent}</span>
                          )}
                        </span>
                        <PickCircle on={on} />
                      </button>
                    </li>
                  )
                })}
              </ul>
              <EpButton surface="sheet" variant="primary" className="mt-2 w-full" disabled={pickedPeople.size === 0} onClick={() => { setPickedTarget(null); show('inviteTargets') }} data-log="chat.tray.invite.continue">{T.continuing}</EpButton>
            </div>
          )}
          {panel === 'inviteTargets' && (
            <div>
              <PanelHeader title={T.invite} onBack={() => show('invite')} />
              {solo && (
                <button type="button" onClick={() => { close(); router.push(`/people/${solo.playerId}/invite/private`) }}
                  className={cn('mb-2 flex min-h-14 w-full flex-col justify-center rounded-2xl border px-4 py-2 text-left hover:bg-gray-50', hitting ? 'bg-[#FBF1DA]' : 'bg-[#E7F0FB]')} data-log="chat.tray.invite.private">
                  <span className="flex items-center gap-2 text-sm font-medium">{hitting ? KIND_LABELS.hitting : KIND_LABELS.private}
                    <span className={cn('rounded-md px-1.5 py-px text-[11px] font-semibold', hitting ? 'text-[#8A5A00]' : 'text-[#1F5FA8]')}>{hitting ? 'Paid hitting' : 'Private'}</span></span>
                  <span className="text-xs text-muted-foreground">{IC.pickTime}</span>
                </button>
              )}
              {targets.length ? (
                <>
                  <ul className="max-h-[154px] divide-y overflow-y-auto rounded-2xl border" role="radiogroup" aria-label={T.invite}>
                    {targets.map((t) => (
                      <li key={t.key}>
                        <button type="button" role="radio" aria-checked={pickedTarget === t.key} onClick={() => setPickedTarget(t.key)}
                          className={cn('flex min-h-14 w-full flex-col justify-center px-4 py-2 text-left hover:bg-gray-50', pickedTarget === t.key && 'bg-clay-50',
                            t.kind === 'private' ? 'bg-[#E7F0FB]' : t.kind === 'group' ? 'bg-[#F0EAFA]' : t.kind === 'hitting' ? 'bg-[#FBF1DA]' : t.kind === 'camp' ? 'bg-[#DFF3F2]' : t.kind === 'tournament' ? 'bg-[#F7E8F6]' : null)}>
                          <span className="flex items-center gap-2 text-sm font-medium">{t.title}{t.kind && (
                            <span className={cn('rounded-md px-1.5 py-px text-[11px] font-semibold',
                              t.kind === 'private' ? 'text-[#1F5FA8]' : t.kind === 'group' ? 'text-[#6B3FA0]' : t.kind === 'hitting' ? 'text-[#8A5A00]' : t.kind === 'camp' ? 'text-[#0B6E73]' : 'text-[#93348F]')}>{t.kind === 'private' ? 'Private' : t.kind === 'group' ? 'Group' : t.kind === 'hitting' ? 'Paid hitting' : t.kind === 'camp' ? 'Camp' : 'Tournament'}</span>)}</span>
                          <span className="text-xs text-muted-foreground">{t.detail}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                  <Button className="mt-2 w-full" disabled={!pickedTarget || busy} onClick={() => show('inviteConfirm')} data-log="chat.inviteToSend">{busy ? IC.sending : IC.send}</Button>
                </>
              ) : (!solo && <p className="text-sm text-muted-foreground">{IC.nothing}</p>)}
            </div>
          )}
          {panel === 'inviteConfirm' && (() => {
            const t = targets.find((x) => x.key === pickedTarget)
            const named = people.filter((p) => pickedPeople.has(p.playerId))
            if (!t || !named.length) return null
            const c = trayInviteConfirm(named, t)
            return (
              <div>
                <PanelHeader title={T.invite} onBack={() => show('inviteTargets')} />
                <InviteConfirmQuestion names={c.names} classTitle={c.classTitle} whenLine={c.whenLine} placePrice={c.placePrice}
                  paysLine={c.paysLine} multi={c.multi} busy={busy} onConfirm={sendInvites} onBack={() => show('inviteTargets')} />
              </div>
            )
          })()}
          {panel === 'location' && (
            <div>
              <PanelHeader title={T.shareLocationTitle} onBack={() => { selectPlace(null); show('tiles') }} />
              <div className="max-h-[182px] overflow-y-auto">
                <button type="button" onClick={requestPin} disabled={busy || pinBusy} aria-pressed={pickedCourt?.id === 'pin'}
                  className="flex min-h-11 w-full items-center gap-2 px-1 text-left disabled:opacity-60" data-log="chat.tray.location.pin">
                  <MapPin className="h-4 w-4 shrink-0 text-emerald-pearl-emerald-green" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-emerald-pearl-text-on-white">Your current location</span>
                    <span className="block truncate text-xs text-emerald-pearl-readable">{pinBusy ? 'Locating…' : pinDenied ? 'Location unavailable' : 'Share a one-time pin'}</span>
                  </span>
                  <PickCircle on={pickedCourt?.id === 'pin'} />
                </button>
                {shared === null || (!shared.length && courts === null) ? (
                  <div className="h-11" aria-busy="true" />
                ) : places.length === 0 ? (
                  coachViewer ? <p className="px-1 py-2 text-sm text-emerald-pearl-readable">{T.noCourts}</p> : null
                ) : (
                  <ul className="mt-1 space-y-2">
                    {places.map((place) => (
                      <li key={place.id}>
                        <button type="button" disabled={busy} onClick={() => selectPlace(place)} aria-pressed={pickedCourt?.id === place.id}
                          className="flex min-h-11 w-full items-center gap-2 rounded-[14px] border border-[#E4E8E6] bg-white px-3 py-2 text-left" data-log={place.shared ? 'chat.tray.location.shared' : 'chat.tray.location.court'}>
                          <MapPin className="h-4 w-4 shrink-0 text-emerald-pearl-emerald-green" aria-hidden />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium text-emerald-pearl-text-on-white">{place.name}</span>
                            <span className="block text-xs text-emerald-pearl-readable line-clamp-2 [overflow-wrap:anywhere]">{place.detail}</span>
                          </span>
                          <PickCircle on={pickedCourt?.id === place.id} />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <EpButton surface="sheet" variant="primary" className="mt-2 w-full" disabled={busy || !pickedCourt}
                onClick={() => { if (pickedCourt) void sendLocation(pickedCourt) }} data-log="chat.tray.location.send">{sendLabel}</EpButton>
            </div>
          )}
          {panel === 'contact' && (
            <div>
              <PanelHeader title={T.contact} onBack={() => show('tiles')} />
              {pickedContact ? (
                <>
                  <div className="max-h-[158px] overflow-y-auto px-4">
                    <ContactCard name={pickedContact.label} roleLine={contactRoleLine(pickedContact)} viewHref={null} />
                  </div>
                  <EpButton surface="sheet" variant="primary" className="mt-2 w-full" disabled={busy} onClick={() => void sendContact(pickedContact)} data-log="chat.tray.contact.send">{sendLabel}</EpButton>
                </>
              ) : contacts === null ? (
                <div className="h-11" aria-busy="true" />
              ) : adults.length === 0 ? (
                <p className="px-1 py-2 text-sm text-emerald-pearl-readable">{T.noContacts}</p>
              ) : (
                <ul className="max-h-[154px] overflow-y-auto">
                  {adults.map((c, i) => (
                    <li key={`${c.target.playerId ?? c.target.providerId ?? i}`}>
                      <button type="button" onClick={() => setPickedContact(c)} className="flex min-h-11 w-full items-center gap-3 px-1 text-left" data-log="chat.tray.contact.person">
                        <Avatar name={c.label} photoUrl={null} size={32} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium text-emerald-pearl-text-on-white">{c.label}</span>
                          {contactRoleLine(c) && <span className="block truncate text-xs text-emerald-pearl-readable">{contactRoleLine(c)}</span>}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
  )
}
