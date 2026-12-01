"use client"
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { TextAreaField, TextField } from '@/components/ui/field'
import { useCommand } from '@/lib/client/api'
import { ask } from '@/lib/client/ask'

export function HostInviteActions({ eventId }: { eventId: string }) {
  const router = useRouter()
  const respond = useCommand('events.respondHost')
  return (
    <div className="flex gap-2">
      <Button size="sm" disabled={respond.pending} onClick={async () => { if (await respond.run({ eventId, accept: true })) router.push(`/events/${eventId}`) }}>Accept</Button>
      <Button size="sm" variant="ghost" disabled={respond.pending} onClick={async () => { if (await respond.run({ eventId, accept: false })) router.refresh() }}>Decline</Button>
    </div>
  )
}

export function PublishButton({ eventId }: { eventId: string }) {
  const router = useRouter()
  const publish = useCommand('events.publish', { success: 'Published' })
  return <Button disabled={publish.pending} onClick={async () => { if (await publish.run({ eventId })) router.refresh() }}>Publish</Button>
}

export function DeleteEventButton({ eventId, noun }: { eventId: string; noun: string }) {
  const router = useRouter()
  const remove = useCommand('events.delete', { success: 'Deleted' })
  return (
    <Button variant="ghost" disabled={remove.pending} onClick={async () => {
      if (await ask(`Delete this ${noun}?`) && (await remove.run({ eventId }))) router.push('/events')
    }}>Delete</Button>
  )
}

export function InviteHostForm({ eventId }: { eventId: string }) {
  const router = useRouter()
  const invite = useCommand('events.inviteHost', { success: 'Invite sent' })
  const [contact, setContact] = useState('')
  return (
    <form className="flex flex-col gap-2 sm:flex-row sm:items-end" onSubmit={async (e) => {
      e.preventDefault()
      const isEmail = contact.includes('@')
      if (await invite.run({ eventId, email: isEmail ? contact.trim() : null, phone: isEmail ? null : contact.trim() })) { setContact(''); router.refresh() }
    }}>
      <TextField className="flex-1" label="Invite a co-host by email or mobile" required value={contact} onChange={(e) => setContact(e.target.value)} />
      <Button variant="outline" disabled={invite.pending}>Invite</Button>
    </form>
  )
}

export function RemoveHostButton({ eventId, hostId }: { eventId: string; hostId: string }) {
  const router = useRouter()
  const remove = useCommand('events.removeHost')
  return <Button size="sm" variant="ghost" disabled={remove.pending} onClick={async () => { if (await remove.run({ eventId, hostId })) router.refresh() }}>Remove</Button>
}

export function LeaveEventButton({ eventId }: { eventId: string }) {
  const router = useRouter()
  const leave = useCommand('events.leave')
  return <Button size="sm" variant="ghost" disabled={leave.pending} onClick={async () => { if (await ask('Stop co-hosting?') && (await leave.run({ eventId }))) router.push('/events') }}>Stop co-hosting</Button>
}

export function WaiverEditor({ eventId, body }: { eventId: string; body: string }) {
  const router = useRouter()
  const save = useCommand('events.setWaiver', { success: 'Waiver saved as a new version' })
  const [text, setText] = useState(body)
  return (
    <form className="space-y-2" onSubmit={async (e) => { e.preventDefault(); if (await save.run({ eventId, body: text })) router.refresh() }}>
      <TextAreaField label="Waiver" rows={6} value={text} onChange={(e) => setText(e.target.value)} />
      <Button variant="outline" size="sm" disabled={save.pending || text.trim() === body.trim()}>Save as a new version</Button>
    </form>
  )
}
