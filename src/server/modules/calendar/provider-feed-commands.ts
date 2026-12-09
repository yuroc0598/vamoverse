import { z } from 'zod'
import { command } from '../../commands/define'
import { connectProviderFeed, disconnectProviderFeed, feedProviders, providerFeedStatus } from './provider-feed'

const forProvider = z.strictObject({ provider: z.enum(feedProviders) })

export const calendarProviderFeedCommands = {
  'calendar.providerFeedStatus': command({
    summary: 'Check the Google and Outlook calendar feed states for your account, without returning private links.',
    access: 'user',
    mutates: false,
    assistant: false,
    input: z.strictObject({}),
    run: ({ actor, db }) => providerFeedStatus(db, actor.userId),
  }),
  'calendar.connectProviderFeed': command({
    summary: 'Create or retrieve your private calendar subscription link for Google or Outlook. This does not sign in to that provider.',
    access: 'user',
    mutates: true,
    assistant: false,
    pumpsDelivery: false,
    input: forProvider,
    run: ({ actor }, { provider }) => connectProviderFeed(actor.userId, provider),
  }),
  'calendar.disconnectProviderFeed': command({
    summary: 'Revoke your Google or Outlook calendar feed link without changing your other calendar links.',
    access: 'user',
    mutates: true,
    assistant: false,
    pumpsDelivery: false,
    input: forProvider,
    run: ({ actor, db }, { provider }) => disconnectProviderFeed(db, actor.userId, provider),
  }),
}

export const isCalendarProviderFeedCommand = (name: string): boolean => Object.hasOwn(calendarProviderFeedCommands, name)
