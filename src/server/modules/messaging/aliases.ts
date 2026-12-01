import { randomInt } from 'crypto'
import type { Db } from '../../db'

export const ALIAS_ADJECTIVES = [
  'Agile', 'Bold', 'Brave', 'Breezy', 'Bright', 'Calm', 'Cheerful', 'Clever', 'Cosmic', 'Daring', 'Dashing', 'Eager', 'Electric', 'Epic',
  'Fearless', 'Fresh', 'Friendly', 'Gentle', 'Gleaming', 'Glowing', 'Golden', 'Grand', 'Happy', 'Hardy', 'Hearty', 'Jazzy', 'Jolly', 'Joyful',
  'Keen', 'Kind', 'Lively', 'Loyal', 'Lucky', 'Majestic', 'Mellow', 'Merry', 'Mighty', 'Nimble', 'Noble', 'Peppy', 'Plucky', 'Proud',
  'Quick', 'Quiet', 'Radiant', 'Rapid', 'Ready', 'Regal', 'Royal', 'Sharp', 'Shiny', 'Silver', 'Smooth', 'Snappy', 'Sparkling', 'Speedy',
  'Spirited', 'Starry', 'Steady', 'Stellar', 'Sturdy', 'Sunny', 'Super', 'Swift', 'Trusty', 'Upbeat', 'Valiant', 'Vivid', 'Wise', 'Witty',
  'Zesty', 'Zippy',
] as const

export const ALIAS_NOUNS = [
  'Acorn', 'Albatross', 'Alpaca', 'Antelope', 'Aspen', 'Badger', 'Beaver', 'Birch', 'Bison', 'Bluebird', 'Breeze', 'Canyon', 'Cardinal',
  'Cedar', 'Cheetah', 'Chipmunk', 'Comet', 'Condor', 'Coral', 'Crane', 'Dolphin', 'Eagle', 'Elk', 'Falcon', 'Finch', 'Flamingo', 'Fox',
  'Gazelle', 'Gecko', 'Giraffe', 'Glacier', 'Hare', 'Hawk', 'Hedgehog', 'Heron', 'Hummingbird', 'Ibex', 'Jaguar', 'Kangaroo', 'Kestrel',
  'Kingfisher', 'Kite', 'Koala', 'Lark', 'Leopard', 'Lion', 'Llama', 'Lynx', 'Maple', 'Meadow', 'Meerkat', 'Meteor', 'Moose', 'Mustang',
  'Narwhal', 'Oak', 'Ocelot', 'Orca', 'Osprey', 'Otter', 'Owl', 'Panda', 'Panther', 'Parrot', 'Pebble', 'Pelican', 'Penguin', 'Pine',
  'Platypus', 'Pony', 'Puffin', 'Quail', 'Rabbit', 'Raccoon', 'Raven', 'Redwood', 'River', 'Robin', 'Rocket', 'Sandpiper', 'Seahorse',
  'Seal', 'Sequoia', 'Sparrow', 'Squirrel', 'Starfish', 'Starling', 'Summit', 'Swallow', 'Swan', 'Tiger', 'Toucan', 'Turtle', 'Walrus',
  'Willow', 'Wolf', 'Wren', 'Yak', 'Zebra',
] as const

const pick = <T>(list: readonly T[]): T => list[randomInt(list.length)]

export async function assignAliases(db: Db, conversationId: string): Promise<void> {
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
    await db.query(`UPDATE conversation_members SET alias = $3, alias_noun = $4 WHERE conversation_id = $1 AND user_id = $2`, [conversationId, userId, alias, noun])
  }
}
