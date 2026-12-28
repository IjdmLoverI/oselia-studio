import { createHash } from 'crypto'

/**
 * Without trusted proxies the first address counts: Vercel overwrites the header, so a visitor
 * cannot fake it. Proxies that append to the header are counted from its end instead.
 */
export function clientIp(headers: Headers, trustedProxies: number) {
  const hops = headers.get('x-forwarded-for')?.split(',') ?? []
  const hop = trustedProxies > 0 ? (hops.at(-trustedProxies) ?? hops[0]) : hops[0]
  return hop?.trim() || 'unknown'
}

export const hashClient = (value: string, secret: string) =>
  createHash('sha256').update(`${value}:${secret}`).digest('hex')
