import { describe, expect, it } from 'vitest'
import { HOST_STATUS_LABELS, hostStatusOf } from '@/lib/events-format'

describe('co-host statuses (77-3)', () => {
  it('renders unknown host statuses as invited, never as a working co-host', () => {
    expect(hostStatusOf('pending_host_approval')).toBe('pending_host_approval')
    for (const status of ['invited', 'pending_host_approval', 'something_new', '', null, undefined]) {
      expect(HOST_STATUS_LABELS[hostStatusOf(status)]).toBe('Invited to co-host')
    }
  })

  it('calls an accepted co-host a co-host', () => {
    expect(HOST_STATUS_LABELS.accepted).toBe('Co-host')
  })

  it('keeps terminal states terminal', () => {
    expect(hostStatusOf('declined')).toBe('declined')
    expect(hostStatusOf('removed')).toBe('removed')
  })
})
