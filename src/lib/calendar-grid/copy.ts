export const CALENDAR_DRAFT_COPY = {
  makeAvailable: 'Make available',
  blockThisTime: 'Block this time',
  editTime: 'Edit time',
  available: 'Available',
  remove: 'Remove',
  removeTitle: 'Remove available time?',
  justThisTime: 'Just this time',
  everyWeek: 'Every week',
  once: 'Once',
  start: 'Start',
  end: 'End',
  court: 'Court',
  save: 'Save',
  saved: 'Saved.',
  removed: 'Removed.',
  minimum: 'Pick at least {n} minutes.',
  passed: 'Pick a time that hasn’t passed.',
  staleReselect: 'Your calendar changed. Select the available time again.',
} as const

export const slotLabel = (date: string, time: string): string => `${date} at ${time}: set availability`

export const availableLabel = (date: string, range: string): string => `${CALENDAR_DRAFT_COPY.available} · ${date} · ${range}`
