import 'server-only'

import config from '@payload-config'
import { sql } from '@payloadcms/db-postgres'
import {
  commitTransaction,
  createLocalReq,
  getPayload,
  initTransaction,
  killTransaction,
  ValidationError,
  type Payload,
  type PayloadRequest,
  type Where,
} from 'payload'
import { z } from 'zod'

import { env } from '@/env'
import { limitDefaults, scheduleDefaults } from '@/globals/AssistantSettings'
import type { Locale } from '@/i18n/routing'
import { getFaqs, getPricing, getProjects, getServices, getSiteSettings } from '@/lib/content'
import type { Rates } from '@/lib/pricing'
import { formatBookingMessage, sendToTelegram } from '@/lib/telegram'

import { assistantTexts } from './defaults'
import {
  CLIENT_WINDOW_MS,
  countUserMessages,
  limitReached,
  type Limits,
  type StoredMessage,
} from './guard'
import type { Knowledge } from './prompt'
import { startOfStudioDay, toStudioTime } from './slots'
import type { BookingRequest, PendingBooking } from './tools'

export type Channel = 'web' | 'telegram'

export type Turn = {
  channel: Channel
  externalId: string
  locale: Locale
  text: string
  ipHash?: string
}

const client = () => getPayload({ config })

const CONVERSATIONS_LOCK = 20261228

/**
 * Runs the work in one transaction, one caller at a time. A message is saved by rewriting the
 * whole list, and a limit is only a limit when nobody else counts at the same moment. The
 * timeouts free the lock when a serverless function is frozen halfway.
 */
async function exclusively<T>(work: (payload: Payload, req: PayloadRequest) => Promise<T>) {
  const payload = await client()
  const req = await createLocalReq({}, payload)
  await initTransaction(req)
  try {
    const { db } = payload.db.sessions![String(await req.transactionID)] as {
      db: typeof payload.db.drizzle
    }
    await db.execute(sql`
      select set_config('lock_timeout', '15s', true),
        set_config('idle_in_transaction_session_timeout', '10s', true)`)
    await db.execute(sql`select pg_advisory_xact_lock(${CONVERSATIONS_LOCK})`)
    const result = await work(payload, req)
    await commitTransaction(req)
    return result
  } catch (error) {
    await killTransaction(req)
    throw error
  }
}

function withDefaults<T extends object>(defaults: T, values?: Partial<T> | null): T {
  const set = Object.entries(values ?? {}).filter(([, value]) => value != null)
  return { ...defaults, ...Object.fromEntries(set) }
}

export async function loadSettings(locale: Locale) {
  const payload = await client()
  const doc = await payload.findGlobal({ slug: 'assistant-settings', locale, depth: 0 })
  const schedule = withDefaults(scheduleDefaults, doc.schedule)

  return {
    enabled: doc.enabled ?? true,
    greeting: doc.greeting?.trim() || assistantTexts.greeting[locale],
    visitInfo: doc.visitInfo?.trim() || assistantTexts.visitInfo[locale],
    schedule: {
      ...schedule,
      workDays: schedule.workDays.length ? schedule.workDays : scheduleDefaults.workDays,
    },
    limits: withDefaults(limitDefaults, doc.limits),
  }
}

export async function loadKnowledge(locale: Locale, visitInfo: string) {
  const [site, pricing, services, projects, faqs] = await Promise.all([
    getSiteSettings(locale),
    getPricing(locale),
    getServices(locale),
    getProjects(locale),
    getFaqs(locale),
  ])

  const rates: Rates = {
    types: pricing.types.map(({ key, pricePerSqm }) => ({ key, pricePerSqm })),
    extras: (pricing.extras ?? []).map(({ key, price, perSqm }) => ({ key, price, perSqm })),
  }

  const knowledge: Knowledge = {
    site: {
      phone: site.phone,
      email: site.email,
      address: site.address,
      hours: site.hours,
      stats: site.stats,
    },
    visitInfo,
    services: services.map(({ title, summary, priceFrom }) => ({ title, summary, priceFrom })),
    rates: pricing.types.map(({ key, pricePerSqm, description }) => ({
      key,
      pricePerSqm,
      description,
    })),
    extras: (pricing.extras ?? []).map(({ key, label, price, perSqm }) => ({
      key,
      label,
      price,
      perSqm,
    })),
    projects: projects.map((project) => ({
      title: project.title,
      category: project.category,
      area: project.area,
      durationWeeks: project.durationWeeks,
      budgetFrom: project.budgetFrom,
      year: project.year,
      district: project.district,
    })),
    faqs: faqs.map(({ question, answer }) => ({ question, answer })),
  }

  return { knowledge, rates, phone: site.phone }
}

const plainMessages = (messages: StoredMessage[] | null | undefined): StoredMessage[] =>
  (messages ?? []).map(({ role, text, at }) => ({ role, text, at }))

/**
 * Checks the limits and saves the visitor's message in one step, before the model is called, so
 * messages sent at the same moment cannot all pass on the same count.
 */
export async function startTurn(
  { channel, externalId, locale, text, ipHash }: Turn,
  { now, limits }: { now: Date; limits: Limits },
) {
  return exclusively(async (payload, req) => {
    const key: Where = {
      and: [{ channel: { equals: channel } }, { externalId: { equals: externalId } }],
    }
    const count = async (since: Date, owner: Where[] = []) => {
      const { docs } = await payload.find({
        collection: 'conversations',
        where: { and: [{ lastMessageAt: { greater_than_equal: since.toISOString() } }, ...owner] },
        pagination: false,
        depth: 0,
        select: { messages: true },
        req,
      })
      return countUserMessages(docs, since)
    }

    const limit = limitReached(
      {
        site: await count(startOfStudioDay(now)),
        client: await count(new Date(now.getTime() - CLIENT_WINDOW_MS), [
          ipHash ? { or: [{ ipHash: { equals: ipHash } }, key] } : key,
        ]),
      },
      limits,
    )
    if (limit) return { limit }

    const { docs } = await payload.find({
      collection: 'conversations',
      where: key,
      limit: 1,
      depth: 0,
      req,
    })
    const history = plainMessages(docs[0]?.messages)
    const at = now.toISOString()
    const messages: StoredMessage[] = [...history, { role: 'user', text, at }]

    const conversation = docs[0]
      ? await payload.update({
          collection: 'conversations',
          id: docs[0].id,
          data: { messages, lastMessageAt: at },
          req,
        })
      : await payload.create({
          collection: 'conversations',
          data: {
            channel,
            externalId,
            locale,
            title: text.slice(0, 120),
            ipHash,
            messages,
            lastMessageAt: at,
            tokens: 0,
          },
          req,
        })
    return { conversationId: conversation.id, history }
  })
}

export async function saveReply(conversationId: number, reply: { text: string; tokens: number }) {
  await exclusively(async (payload, req) => {
    const current = await payload.findByID({
      collection: 'conversations',
      id: conversationId,
      depth: 0,
      req,
    })
    const at = new Date().toISOString()

    await payload.update({
      collection: 'conversations',
      id: conversationId,
      data: {
        messages: [...plainMessages(current.messages), { role: 'assistant', text: reply.text, at }],
        lastMessageAt: at,
        tokens: (current.tokens ?? 0) + reply.tokens,
      },
      req,
    })
  })
}

export async function takenVisits(from: Date) {
  const payload = await client()
  const { docs } = await payload.find({
    collection: 'bookings',
    where: { and: [{ slot: { exists: true } }, { visitAt: { greater_than: from.toISOString() } }] },
    pagination: false,
    depth: 0,
    select: { visitAt: true },
  })
  return docs.map((doc) => new Date(doc.visitAt))
}

export async function activeBooking(conversationId: number) {
  const payload = await client()
  const conversation = await payload.findByID({
    collection: 'conversations',
    id: conversationId,
    depth: 1,
    select: { booking: true },
  })
  const booking = conversation.booking
  if (!booking || typeof booking === 'number' || booking.status === 'cancelled') return null
  return toStudioTime(new Date(booking.visitAt))
}

const pendingSchema = z.object({
  turn: z.string(),
  slot: z.string(),
  name: z.string(),
  phone: z.string(),
  address: z.string(),
  renovationType: z.enum(['cosmetic', 'capital', 'designer']).optional(),
  area: z.number().optional(),
  notes: z.string().optional(),
})

export async function readPending(conversationId: number): Promise<PendingBooking | null> {
  const payload = await client()
  const conversation = await payload.findByID({
    collection: 'conversations',
    id: conversationId,
    depth: 0,
    select: { pendingBooking: true },
  })
  const parsed = pendingSchema.safeParse(conversation.pendingBooking)
  return parsed.success ? parsed.data : null
}

export async function writePending(conversationId: number, pending: PendingBooking | null) {
  await exclusively((payload, req) =>
    payload.update({
      collection: 'conversations',
      id: conversationId,
      data: { pendingBooking: pending },
      req,
    }),
  )
}

export async function createBooking(
  request: BookingRequest,
  { conversationId, channel, locale }: { conversationId: number; channel: Channel; locale: Locale },
) {
  try {
    await exclusively(async (payload, req) => {
      const booking = await payload.create({
        collection: 'bookings',
        data: {
          name: request.name,
          phone: request.phone,
          address: request.address,
          visitAt: request.visitAt.toISOString(),
          renovationType: request.renovationType,
          area: request.area,
          notes: request.notes,
          status: 'new',
          source: channel,
          locale,
          conversation: conversationId,
        },
        req,
      })
      await payload.update({
        collection: 'conversations',
        id: conversationId,
        data: { booking: booking.id },
        req,
      })
    })
  } catch (error) {
    if (error instanceof ValidationError) return 'taken' as const
    if (error instanceof Error && /unique|duplicate/i.test(error.message)) return 'taken' as const
    throw error
  }

  try {
    await sendToTelegram(formatBookingMessage({ ...request, source: channel, locale }), {
      token: env.TELEGRAM_BOT_TOKEN,
      chatId: env.TELEGRAM_CHAT_ID,
    })
  } catch (error) {
    console.error('Telegram booking notification failed', error)
  }

  return 'created' as const
}
