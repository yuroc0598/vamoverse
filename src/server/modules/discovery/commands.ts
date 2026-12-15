import { z } from 'zod'
import { command } from '../../commands/define'
import { profileSlug } from '../../schemas'
import { findPage, findSearch, findSearchInput } from './find'
import { fixtureBusinessNow } from '../../business-clock'
import { findInput, findProviders, findSessions } from './discovery'
import { coachClientContext } from '../clients/client-context'
import { playerProfile, searchPlayers } from './players'

export const discoveryCommands = {
  'players.search': command({
    summary: 'Find’s Players switch: search adults by name or @username (a query starting with @ matches usernames that start with it), or by a full phone number (exact match on a verified number only). An empty query is the default list. Results are near you first: your city, then other cities by distance between city centers, then the rest by name; with no city of yours, by name. Lists coaches, paid hitting partners and players (role says which); never kids. A coach also gets the kids of their active clients (name and age only), never other parents’ kids. Follows each person’s Who can find me: everyone (the default), connections (only people they’re connected to) or none; blocks either way leave people out. The lesson For list is messages.contacts (your connections, whatever their setting). phone is your query as a phone number when it reads as one (for inviting by phone when nobody matches). At most 20 results; 30 searches a minute. Each result flags isStudent when the person has an active lesson relationship with you. For a coach, a query that reads as a phone prefix (3 or more digits) also matches stored numbers containing those digits, only among the people they coach; everyone else matches a phone only in full on a verified number. Names still match. Optional filters, applied before the limit: role (coach, hitter, player; a dual-role adult matches both), level (low: NTRP 3.5 or lower, high: NTRP 4.0 or higher; only the NTRP on the profile counts, never inferred), area (the exact city), nearMiles (a radius from your own city, only when your city has real distance data; then the reply carries nearApplied and nearCity, and without it no Near heading is true), limit (up to 50) and adultOnly (no kids field content).',
    access: 'user',
    mutates: false,
    input: z.object({
      query: z.string().max(80),
      adultOnly: z.boolean().optional(),
      role: z.enum(['coach', 'hitter', 'player']).optional(),
      level: z.enum(['low', 'high']).optional(),
      area: z.string().trim().max(80).optional(),
      nearMiles: z.number().min(1).max(200).optional(),
      limit: z.number().int().min(1).max(50).optional(),
    }),
    run: ({ actor, db }, { query, ...options }) => searchPlayers(db, actor, query, options),
  }),

  'players.profile': command({
    summary: 'The adult profile a Find → Players row opens (the target kind adult; providers keep their own /p page): name, @username, photo, role, city, their About me intro (aboutMe, null when empty), rating text, your connection state (connected, sent, received or none) and your connection state. Display fields only: no player id, kids, family, contact details or notes. Rechecked on every open: the person must still be an adult you can see (not deleted, not blocked either way, their Who can find me setting, and the same adults a non-coach can find), otherwise it is not found. Reads only; 120 a minute.',
    access: 'user',
    mutates: false,
    input: z.object({ userId: z.string().min(1).max(80) }),
    run: ({ actor, db }, { userId }) => playerProfile(db, actor, userId),
  }),

  'players.clientContext': command({
    summary: 'For a coach looking at an adult’s profile (the one players.profile returns): whether that adult is one of your active clients, and if so their playerId (what messages.start and invites.targets take) and your own prepaid summary for them (the same prepaid clients.get returns, or null when nothing is usable). The answer is only { client: null } or { client: { playerId, prepaid } }: never a name, notes, owed amount, payer, guardian or child. A parent whose children are your clients, an archived or removed client, and anyone who is not your client get { client: null }. A person you cannot see (deleted, not an adult, blocked either way, or their Who can find me setting) is not found, exactly as players.profile. Messaging and inviting still check their own rules when you use them. Reads only; 120 a minute.',
    access: 'provider',
    mutates: false,
    assistant: false,
    input: z.object({ userId: z.string().min(1).max(80) }),
    run: ({ actor, db }, { userId }) => coachClientContext(db, actor, userId),
  }),

  'find.search': command({
    summary: 'Find: your coaches, people (coaches and paid hitting partners) and sessions or camps, filtered by what (private, group, paid hitting, camp, tournament; a legacy two-to-four player lesson counts as group), who it’s for (you or a kid), level (on by default: only what fits that player’s rating; off: everything, marked when the coach will need to OK it), day, time of day, a maximum price and a search box (name, club or area). Soonest open time first. Every card carries its type (lessonKind, typeText), exact start and end with the slot’s own timezone, capacity and spots left, availability (open, or waitlist only when that target takes a waitlist), weekly and recurrence, camp dayCount, the price as a number, the coach’s photo (or none) and its target. An empty what includes real published private and paid-hitting sessions. audience (adults or kids) filters independently of forPlayerId, which is one of your managed players, null for no selected player, or absent for your own fit. Hard eligibility is never bypassed; closed, cancelled, blocked and deleted-account items are left out. Optional inclusive local date and start-minute ranges require both bounds and are ANDed with the legacy filters. A camp or tournament matches on any scheduled local date, but only its first scheduled day’s start minute. Price bounds are inclusive; events use their from-price. The session window is 14 days by default, extends through the requested local end date, and never goes beyond 90 days.',
    access: 'public',
    mutates: false,
    input: findSearchInput,
    run: ({ actor, db }, input) => findSearch(db, actor, input),
  }),

  'find.page': command({
    summary: 'A coach or paid hitting partner’s page: profile, where they teach, prices, a 14-day strip of open times (each with Book), weekly groups, camps, lesson packs, and Ask a question.',
    access: 'public',
    mutates: false,
    input: z.object({ slug: profileSlug }),
    run: ({ actor, db }, { slug }) => findPage(db, actor, slug, fixtureBusinessNow()),
  }),

  'find.providers': command({
    summary: 'Find coaches and paid hitting partners (optionally by type, area, or name), soonest availability first.',
    access: 'public',
    mutates: false,
    input: findInput,
    run: ({ db }, input) => findProviders(db, input),
  }),

  'find.sessions': command({
    summary: 'Find open group clinics in the next two weeks (optionally by area or keyword).',
    access: 'public',
    mutates: false,
    input: findInput,
    run: ({ db }, input) => findSessions(db, input),
  }),
}
