import { randomInt } from 'crypto'
import { db, tx } from '../../db'

export const ALIAS_ADJECTIVES = [
  'Agile', 'Bold', 'Bouncy', 'Brave', 'Breezy', 'Bright', 'Buoyant', 'Calm', 'Cheerful', 'Chipper', 'Clever', 'Cosmic', 'Crisp', 'Daring',
  'Dashing', 'Dazzling', 'Eager', 'Electric', 'Epic', 'Fearless', 'Fresh', 'Friendly', 'Gentle', 'Gleaming', 'Glowing', 'Golden',
  'Graceful', 'Grand', 'Hearty', 'Hopeful', 'Humble', 'Jaunty', 'Jazzy', 'Joyful', 'Kind', 'Lively', 'Loyal', 'Lucid', 'Lucky', 'Majestic',
  'Mellow', 'Mighty', 'Nifty', 'Nimble', 'Peppy', 'Playful', 'Plucky', 'Polished', 'Quick', 'Quiet', 'Radiant', 'Rapid', 'Ready',
  'Shiny', 'Silver', 'Smooth', 'Snappy', 'Sparkling', 'Speedy', 'Spirited', 'Starry', 'Steady', 'Stellar', 'Sturdy', 'Sunlit', 'Super',
  'Tidy', 'Trusty', 'Twinkly', 'Upbeat', 'Valiant', 'Vibrant', 'Vivid', 'Witty', 'Zealous', 'Zesty', 'Zippy',
] as const

export const ALIAS_NOUNS = [
  'Aardvark', 'Acorn', 'Albatross', 'Alpaca', 'Anteater', 'Antelope', 'Armadillo', 'Avocet', 'Axolotl', 'Badger', 'Bamboo', 'Barracuda',
  'Beetle', 'Bison', 'Bittern', 'Bluebell', 'Bluebird', 'Bluejay', 'Bobcat', 'Boulder', 'Breeze', 'Buffalo', 'Bumblebee', 'Butterfly',
  'Cactus', 'Camel', 'Canary', 'Canyon', 'Capybara', 'Caracal', 'Caribou', 'Cascade', 'Catfish', 'Chameleon', 'Chamois', 'Cheetah',
  'Chickadee', 'Chinchilla', 'Chipmunk', 'Cicada', 'Cloud', 'Clownfish', 'Coati', 'Comet', 'Compass', 'Condor', 'Cormorant',
  'Cricket', 'Curlew', 'Cuttlefish', 'Dolphin', 'Dormouse', 'Dove', 'Dragonfly', 'Duckling', 'Dune', 'Dunlin', 'Eagle', 'Egret',
  'Eland', 'Elk', 'Emu', 'Ermine', 'Falcon', 'Fennec', 'Ferret', 'Firefly', 'Fjord', 'Flamingo', 'Galaxy', 'Gannet', 'Gazelle', 'Gecko',
  'Gerbil', 'Geyser', 'Giraffe', 'Glacier', 'Gnu', 'Goldfinch', 'Goldfish', 'Goose', 'Gopher', 'Grasshopper', 'Grebe', 'Gull', 'Guppy',
  'Hamster', 'Harbor', 'Hare', 'Hedgehog', 'Honeybee', 'Horizon', 'Hornbill', 'Hummingbird', 'Ibex', 'Ibis', 'Iceberg', 'Iguana', 'Impala',
  'Island', 'Jackrabbit', 'Jaguar', 'Jellyfish', 'Kangaroo', 'Kestrel', 'Kingfisher', 'Kinkajou', 'Kittiwake', 'Kiwi', 'Koala', 'Koi',
  'Kookaburra', 'Kudu', 'Ladybug', 'Lagoon', 'Lantern', 'Lapwing', 'Lemming', 'Leopard', 'Lion', 'Lionfish', 'Llama', 'Lobster', 'Lotus',
  'Lynx', 'Macaw', 'Magpie', 'Mallard', 'Manatee', 'Manta', 'Margay', 'Marlin', 'Marmot', 'Meerkat', 'Mesa', 'Meteor', 'Mink', 'Minnow',
  'Mongoose', 'Moonbeam', 'Moose', 'Moth', 'Mountain', 'Muskox', 'Mustang', 'Narwhal', 'Nebula', 'Nectar', 'Newt', 'Nightingale',
  'Nuthatch', 'Oak', 'Oasis', 'Ocelot', 'Octopus', 'Okapi', 'Opossum', 'Orca', 'Orchard', 'Oriole', 'Oryx', 'Osprey', 'Ostrich', 'Otter',
  'Owl', 'Panda', 'Pangolin', 'Panther', 'Parakeet', 'Parrot', 'Pebble', 'Pelican', 'Penguin', 'Petrel', 'Pheasant', 'Pika', 'Pine',
  'Pinecone', 'Planet', 'Platypus', 'Plover', 'Pony', 'Porcupine', 'Porpoise', 'Prairie', 'Puffin', 'Puma', 'Quail', 'Quartz', 'Quetzal',
  'Quokka', 'Rabbit', 'Raccoon', 'Rainbow', 'Raindrop', 'Redstart', 'Redwood', 'Reef', 'Reindeer', 'Riverbed', 'Roadrunner', 'Rocket',
  'Salamander', 'Salmon', 'Sandbar', 'Sandpiper', 'Seahorse', 'Seal', 'Seashell', 'Serval', 'Shearwater', 'Skylark', 'Snowdrop', 'Sparrow',
  'Springbok', 'Sprout', 'Spruce', 'Squid', 'Squirrel', 'Starfish', 'Starlight', 'Starling', 'Stingray', 'Stork', 'Stream', 'Sunbeam',
  'Sunbird', 'Sunflower', 'Swordfish', 'Tadpole', 'Tapir', 'Tern', 'Thistle', 'Thrush', 'Thunder', 'Tide', 'Tiger',
  'Tortoise', 'Toucan', 'Trout', 'Tulip', 'Tuna', 'Tundra', 'Turnstone', 'Turtle', 'Valley', 'Volcano', 'Vole', 'Wagtail', 'Wallaby',
  'Walnut', 'Warbler', 'Waterfall', 'Waxwing', 'Wildebeest', 'Wombat', 'Yak', 'Zebra', 'Zebu', 'Zephyr',
] as const

const pick = <T>(list: readonly T[]): T => list[randomInt(list.length)]

export const GROUP_ALIAS_LOCK_CLASS = 1_196_310_860

export async function assignAliases(conversationId: string): Promise<void> {
  const pending = await db.query<{ userId: string }>(
    `SELECT user_id AS "userId" FROM conversation_members WHERE conversation_id = $1 AND alias IS NULL ORDER BY joined_at, user_id`, [conversationId])
  for (const { userId } of pending) await assignOne(conversationId, userId)
}

async function assignOne(conversationId: string, userId: string): Promise<void> {
  await tx(async (t) => {
    await t.query(`SELECT pg_advisory_xact_lock($1::int, hashtext($2))`, [GROUP_ALIAS_LOCK_CLASS, conversationId])
    const rows = await t.query<{ userId: string; alias: string | null; noun: string | null }>(
      `SELECT user_id AS "userId", alias, alias_noun AS noun FROM conversation_members WHERE conversation_id = $1 AND (alias IS NOT NULL OR user_id = $2)`, [conversationId, userId])
    const mine = rows.find((x) => x.userId === userId)
    if (!mine || mine.alias !== null) return
    const aliases = new Set(rows.flatMap((x) => (x.alias === null ? [] : [x.alias])))
    const nouns = new Set(rows.flatMap((x) => (x.noun === null ? [] : [x.noun])))
    const freeNouns = ALIAS_NOUNS.filter((n) => !nouns.has(n))
    let noun = freeNouns.length ? pick(freeNouns) : ''
    for (let n = 2; !noun; n++) {
      const numbered = `${pick(ALIAS_NOUNS)} ${n}`
      if (!nouns.has(numbered)) noun = numbered
    }
    let alias = `${pick(ALIAS_ADJECTIVES)} ${noun}`
    while (aliases.has(alias)) alias = `${pick(ALIAS_ADJECTIVES)} ${noun}`
    await t.query(`UPDATE conversation_members SET alias = $3, alias_noun = $4 WHERE conversation_id = $1 AND user_id = $2 AND alias IS NULL`, [conversationId, userId, alias, noun])
  })
}
