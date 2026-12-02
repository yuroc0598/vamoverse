import { z } from 'zod'
import { command } from '../../commands/define'
import { profileSlug } from '../../schemas'
import { findPage, findSearch, findSearchInput } from './find'
import { findInput, findProviders, findSessions } from './discovery'
import { searchPlayers } from './players'

export const discoveryCommands = {
  'players.search': command({
    summary: 'Find’s Players switch: search adults by name or @username (a query starting with @ matches usernames that start with it), or by a full phone number (exact match on a verified number only). An empty query is the default list. Results are near you first: your city, then other cities by distance between city centers, then the rest by name; with no city of yours, by name. Lists coaches, paid hitting partners and players (role says which); never kids. A coach also gets each parent’s kids (name and age only). Follows each person’s Who can find me: everyone (the default), connections (only people they’re connected to) or none; blocks either way leave people out. The lesson For list is messages.contacts (your connections, whatever their setting). phone is your query as a phone number when it reads as one (for inviting by phone when nobody matches). At most 20 results; 30 searches a minute.',
    access: 'user',
    mutates: false,
    input: z.object({ query: z.string().max(80) }),
    run: ({ actor, db }, { query }) => searchPlayers(db, actor, query),
  }),

  'find.search': command({
    summary: 'Find: your coaches, people (coaches and paid hitting partners) and sessions or camps, filtered by what (private, semi-private, group, paid hitting, camp, tournament), who it’s for (you or a kid), level (on by default: only what fits that player’s rating; off: everything, marked when the coach will need to OK it), day, time of day, a maximum price and a search box (name, club or area). Soonest open time first.',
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
    run: ({ actor, db }, { slug }) => findPage(db, actor, slug),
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
