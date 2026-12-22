import config from '@payload-config'
import { getPayload } from 'payload'

import { retentionCutoff } from '../src/lib/retention'

const hours = Number(process.env.DEMO_RETENTION_HOURS ?? 24)
const cutoff = retentionCutoff(new Date(), hours)

if (!cutoff) {
  console.log('Retention is off, nothing to purge.')
  process.exit(0)
}

const payload = await getPayload({ config })
for (const collection of ['leads', 'bookings', 'conversations'] as const) {
  const { docs } = await payload.delete({
    collection,
    where: { createdAt: { less_than: cutoff.toISOString() } },
  })
  console.log(`Purged ${docs.length} old ${collection}`)
}
process.exit(0)
