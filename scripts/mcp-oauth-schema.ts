import { PGlite } from '@electric-sql/pglite'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'
import { Pool } from 'pg'
import { Kysely, PostgresDialect } from 'kysely'
import { getMigrations } from 'better-auth/db/migration'
import type { AddressInfo } from 'net'

async function main(): Promise<void> {
  const pglite = await PGlite.create()
  const server = new PGLiteSocketServer({ db: pglite, port: 0, host: '127.0.0.1', maxConnections: 4 })
  await server.start()
  const { port } = (server as unknown as { server: { address(): AddressInfo } }).server.address()
  process.env.DATABASE_URL = `postgres://postgres@127.0.0.1:${port}/postgres`
  const { migrate } = await import('../src/server/migrate')
  await migrate()
  const { buildOAuthOptionsForMigration } = await import('../src/server/mcp/oauth/instance')
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 })
  const kysely = new Kysely<Record<string, Record<string, unknown>>>({ dialect: new PostgresDialect({ pool }) })
  try {
    const plan = await getMigrations(buildOAuthOptionsForMigration({ db: kysely, type: 'postgres' }) as never)
    const sql = await plan.compileMigrations()
    process.stdout.write(`-- Connect your AI agent (release 6.5): Better Auth + MCP OAuth authorization server tables.\n-- Generated from pinned packages (better-auth + @better-auth/* 1.7.30); do not hand-edit.\n\n${sql}`)
    if (plan.unsafeChanges.length || plan.schemaProblems.length) {
      process.stderr.write(`UNSAFE: ${plan.unsafeChanges.join('; ')}\nSCHEMA: ${plan.schemaProblems.join('; ')}\n`)
      process.exitCode = 1
    }
  } finally {
    const { closeDb } = await import('../src/server/db')
    await closeDb()
    await kysely.destroy()
    await pool.end()
    await server.stop()
    await pglite.close()
  }
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`)
  process.exitCode = 1
})
