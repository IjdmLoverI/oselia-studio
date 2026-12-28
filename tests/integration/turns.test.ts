import config from '@payload-config'
import { randomUUID } from 'crypto'
import { getPayload, type Payload } from 'payload'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import type { Turn } from '@/lib/assistant/store'
import { createBooking, saveReply, startTurn, writePending } from '@/lib/assistant/store'

let payload: Payload
const visitor = `test-${randomUUID()}`
const limits = { perClient: 5, perDay: 100_000 }

const turn = (overrides: Partial<Turn> = {}): Turn => ({
  channel: 'web',
  externalId: randomUUID(),
  locale: 'en',
  text: 'How much is a renovation?',
  ipHash: `${visitor}-${randomUUID()}`,
  ...overrides,
})

const start = (value: Turn, custom = limits) =>
  startTurn(value, { now: new Date(), limits: custom })

async function startedTurn(value: Turn) {
  const started = await start(value)
  if ('limit' in started) throw new Error(`Refused: ${started.limit}`)
  return started
}

beforeAll(async () => {
  payload = await getPayload({ config })
})

afterAll(async () => {
  await payload.delete({ collection: 'bookings', where: { name: { equals: visitor } } })
  await payload.delete({ collection: 'conversations', where: { ipHash: { like: visitor } } })
  await payload.destroy()
})

describe('parallel turns', () => {
  it('lets only the visitor limit through', async () => {
    const ipHash = `${visitor}-burst`
    const results = await Promise.all(Array.from({ length: 20 }, () => start(turn({ ipHash }))))
    expect(results.filter((result) => 'limit' in result && result.limit === 'client')).toHaveLength(
      15,
    )
  })

  it('counts a conversation continued from another address', async () => {
    const externalId = randomUUID()
    for (let index = 0; index < limits.perClient; index++) await startedTurn(turn({ externalId }))
    expect(await start(turn({ externalId }))).toEqual({ limit: 'client' })
  })

  it('stops the whole site at the daily limit', async () => {
    await startedTurn(turn())
    expect(await start(turn(), { perClient: 5, perDay: 1 })).toEqual({ limit: 'site' })
  })

  it('keeps every message of one conversation', async () => {
    const same = turn()
    const texts = ['one', 'two', 'three', 'four']
    const [first] = await Promise.all(
      texts.map(async (text) => {
        const { conversationId } = await startedTurn({ ...same, text })
        await Promise.all([
          saveReply(conversationId, { text: `reply to ${text}`, tokens: 10 }),
          writePending(conversationId, null),
        ])
        return conversationId
      }),
    )

    const saved = await payload.findByID({ collection: 'conversations', id: first!, depth: 0 })
    expect(saved.messages?.map(({ text }) => text).sort()).toEqual(
      [...texts, ...texts.map((text) => `reply to ${text}`)].sort(),
    )
    expect(saved.tokens).toBe(40)
  })
})

describe('createBooking', () => {
  const request = {
    slot: '2090-01-02T10:00',
    name: visitor,
    phone: '+380671234567',
    address: 'Obolon',
    visitAt: new Date(Date.UTC(2090, 0, 2, 8, Math.floor(Math.random() * 60))),
  }

  it('leaves no visit behind when it cannot be linked to the conversation', async () => {
    const { conversationId } = await startedTurn(turn())
    vi.spyOn(payload, 'update').mockRejectedValueOnce(new Error('connection lost'))
    await expect(
      createBooking(request, { conversationId, channel: 'web', locale: 'en' }),
    ).rejects.toThrow('connection lost')
    const { totalDocs } = await payload.count({
      collection: 'bookings',
      where: { name: { equals: visitor } },
    })
    expect(totalDocs).toBe(0)
  })

  it('gives one time to one of two visitors', async () => {
    const [a, b] = [await startedTurn(turn()), await startedTurn(turn())]
    const results = await Promise.all(
      [a, b].map(({ conversationId }) =>
        createBooking(request, { conversationId, channel: 'web', locale: 'en' }),
      ),
    )
    expect(results.sort()).toEqual(['created', 'taken'])
  })
})
