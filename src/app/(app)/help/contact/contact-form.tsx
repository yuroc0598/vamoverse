"use client"
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { TextAreaField } from '@/components/ui/field'
import { useAction } from '@/lib/client/actions'
import { sendSupportMessage } from '@/api/sdk.gen'
import { HELP_COPY as C } from '@/lib/format'

export function ContactForm() {
  const router = useRouter()
  const [message, setMessage] = useState('')
  const submit = useAction(sendSupportMessage, { success: C.contactSent })
  const empty = message.trim() === ''
  return (
    <form className="space-y-3" onSubmit={async (e) => {
      e.preventDefault()
      if (empty) return
      if (await submit.run({ body: { message: message.trim() } })) router.push('/help')
    }}>
      <TextAreaField label={C.contactMessageLabel} value={message} onChange={(e) => setMessage(e.target.value)}
        placeholder={C.contactMessageHint} rows={6} maxLength={2000} data-log="help.contactMessage" />
      <Button type="submit" disabled={empty || submit.pending} data-log="help.contactSend">{C.contactSend}</Button>
    </form>
  )
}
