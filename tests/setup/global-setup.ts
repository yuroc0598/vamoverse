import { PGlite } from '@electric-sql/pglite'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'
import type { AddressInfo } from 'net'
import { startApi } from './api-server'

export default async function setup() {
  let stop = async () => {}
  if (process.env.TEST_DATABASE_URL) {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL
  } else {
    const pglite = await PGlite.create()
    const server = new PGLiteSocketServer({ db: pglite, port: 0, host: '127.0.0.1', maxConnections: 4 })
    await server.start()
    const { port } = (server as unknown as { server: { address(): AddressInfo } }).server.address()
    process.env.DATABASE_URL = `postgres://postgres@127.0.0.1:${port}/postgres`
    process.env.PG_POOL_MAX = '1'
    stop = async () => { await server.stop(); await pglite.close() }
  }
  const { migrate } = await import('@/server/migrate')
  const { closeDb } = await import('@/server/db')
  await migrate()
  await closeDb()
  const stopApi = await startApi()
  return async () => { await stopApi(); await stop() }
}
