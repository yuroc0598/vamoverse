import type { Db } from '@/server/db'

type Hook = [pattern: RegExp, run: () => Promise<void>]

export interface Interleave {
  after?: Hook[]
  before?: Hook[]
}

export function interleave(base: Db, hooks: Interleave): Db {
  const spent = new Set<Hook>()
  const fire = async (list: Hook[] | undefined, text: string) => {
    for (const hook of list ?? []) {
      if (spent.has(hook) || !hook[0].test(text)) continue
      spent.add(hook)
      await hook[1]()
    }
  }
  return {
    async query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<T[]> {
      await fire(hooks.before, text)
      const rows = await base.query<T>(text, params)
      await fire(hooks.after, text)
      return rows
    },
  }
}

export const ACCESS_CHECKED = /FROM conversation_members (?:cm )?WHERE (?:cm\.)?conversation_id = \$1 AND (?:cm\.)?user_id = \$2 AND (?:cm\.)?left_at IS NULL/
export const FINAL_CHECK = /\) AS ok$/
