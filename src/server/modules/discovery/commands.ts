import { z } from 'zod'
import { command } from '../../commands/define'
import { profileSlug } from '../../schemas'
import { findPage, findSearch, findSearchInput } from './find'
import { findInput, findProviders, findSessions } from './discovery'

export const discoveryCommands = {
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
