import { sendRequest } from '@/lib/client/actions'

export function joinRegistrationWaitlist(registrationId: string): Promise<unknown> {
  return sendRequest({ method: 'POST', path: `/v1/registrations/${registrationId}/join-waitlist`, body: {} })
}
