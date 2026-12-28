import { describe, expect, it } from 'vitest'

import { clientIp } from '@/lib/client'

const from = (value?: string) => new Headers(value ? { 'x-forwarded-for': value } : {})

describe('clientIp', () => {
  it('takes the first address when no proxy is configured', () => {
    expect(clientIp(from('203.0.113.7, 10.0.0.1'), 0)).toBe('203.0.113.7')
  })

  it('ignores what the visitor wrote before the trusted proxies', () => {
    expect(clientIp(from('1.2.3.4, 203.0.113.7'), 1)).toBe('203.0.113.7')
    expect(clientIp(from('1.2.3.4, 203.0.113.7, 10.0.0.1'), 2)).toBe('203.0.113.7')
  })

  it('copes with a short or missing header', () => {
    expect(clientIp(from('203.0.113.7'), 2)).toBe('203.0.113.7')
    expect(clientIp(from(), 1)).toBe('unknown')
  })
})
