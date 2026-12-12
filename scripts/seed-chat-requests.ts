import { closeDb } from '../src/server/db'
import { chatRequestsReport, seedChatRequestsFixture } from './seed-data'
process.env.VAMO_SEED_SILENT = '1'

seedChatRequestsFixture()
  .then(async (done) => {
    console.log(done ? 'Lee asked Alex to connect, and Maya asked Dave.' : 'Both connection requests are already there.')
    const report = await chatRequestsReport()
    console.log(JSON.stringify({ requests: report.requests.length, notifications: report.notifications, limits: report.limits, devices: report.devices, connections: report.connections }))
  })
  .catch((error) => { console.error(error); process.exitCode = 1 })
  .finally(closeDb)
