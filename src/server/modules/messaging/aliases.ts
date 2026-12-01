import { randomInt } from 'crypto'
import type { Db } from '../../db'
import { isUniqueViolation } from '../../errors'

export const ALIAS_ADJECTIVES = [
  'Agile', 'Bold', 'Brave', 'Breezy', 'Bright', 'Calm', 'Cheerful', 'Clever', 'Cosmic', 'Daring', 'Dashing', 'Eager', 'Electric', 'Epic',
  'Fearless', 'Fresh', 'Friendly', 'Gentle', 'Gleaming', 'Glowing', 'Golden', 'Grand', 'Hardy', 'Hearty', 'Jazzy', 'Joyful',
  'Keen', 'Kind', 'Lively', 'Loyal', 'Lucky', 'Majestic', 'Mellow', 'Mighty', 'Nimble', 'Noble', 'Peppy', 'Plucky',
  'Quick', 'Quiet', 'Radiant', 'Rapid', 'Ready', 'Sharp', 'Shiny', 'Silver', 'Smooth', 'Snappy', 'Sparkling', 'Speedy',
  'Spirited', 'Starry', 'Steady', 'Stellar', 'Sturdy', 'Super', 'Trusty', 'Upbeat', 'Valiant', 'Vivid', 'Wise', 'Witty',
  'Zesty', 'Zippy',
] as const

export const ALIAS_NOUNS = [
  'Acorn', 'Albatross', 'Alpaca', 'Antelope', 'Badger', 'Bison', 'Bluebird', 'Breeze', 'Canyon', 'Cardinal',
  'Cheetah', 'Chipmunk', 'Comet', 'Condor', 'Dolphin', 'Eagle', 'Elk', 'Falcon', 'Flamingo', 'Fox',
  'Gazelle', 'Gecko', 'Giraffe', 'Glacier', 'Hare', 'Hawk', 'Hedgehog', 'Heron', 'Hummingbird', 'Ibex', 'Jaguar', 'Kangaroo', 'Kestrel',
  'Kingfisher', 'Koala', 'Leopard', 'Lion', 'Llama', 'Lynx', 'Meerkat', 'Meteor', 'Moose', 'Mustang',
  'Narwhal', 'Oak', 'Ocelot', 'Orca', 'Osprey', 'Otter', 'Owl', 'Panda', 'Panther', 'Parrot', 'Pebble', 'Pelican', 'Penguin', 'Pine',
  'Platypus', 'Pony', 'Puffin', 'Quail', 'Rabbit', 'Raccoon', 'Redwood', 'Rocket', 'Sandpiper', 'Seahorse',
  'Seal', 'Sparrow', 'Squirrel', 'Starfish', 'Starling', 'Tiger', 'Toucan', 'Turtle',
  'Wolf', 'Yak', 'Zebra',
] as const

const pick = <T>(list: readonly T[]): T => list[randomInt(list.length)]

export async function assignAliases(db: Db, conversationId: string, attempt = 0): Promise<void> {
  const pending = await db.query<{ userId: string }>(
    `SELECT user_id AS "userId" FROM conversation_members WHERE conversation_id = $1 AND alias IS NULL ORDER BY joined_at, user_id`, [conversationId])
  if (!pending.length) return
  const taken = await db.query<{ alias: string; noun: string }>(
    `SELECT alias, alias_noun AS noun FROM conversation_members WHERE conversation_id = $1 AND alias IS NOT NULL`, [conversationId])
  const aliases = new Set(taken.map((t) => t.alias))
  const nouns = new Set(taken.map((t) => t.noun))
  for (const { userId } of pending) {
    const freeNouns = ALIAS_NOUNS.filter((n) => !nouns.has(n))
    let alias = ''
    let noun = ''
    do {
      noun = pick(freeNouns.length ? freeNouns : ALIAS_NOUNS)
      alias = `${pick(ALIAS_ADJECTIVES)} ${noun}`
    } while (aliases.has(alias))
    aliases.add(alias)
    nouns.add(noun)
    try {
      await db.query(`UPDATE conversation_members SET alias = $3, alias_noun = $4 WHERE conversation_id = $1 AND user_id = $2 AND alias IS NULL`, [conversationId, userId, alias, noun])
    } catch (error) {
      if (!isUniqueViolation(error) || attempt >= 5) throw error
      return assignAliases(db, conversationId, attempt + 1)
    }
  }
}
