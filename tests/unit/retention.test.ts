import { describe, expect, it } from 'vitest'

import { retentionCutoff } from '@/lib/retention'

describe('retentionCutoff', () => {
  const now = new Date('2026-12-22T12:00:00Z')

  it('goes back by the given number of hours', () => {
    expect(retentionCutoff(now, 24)?.toISOString()).toBe('2026-12-21T12:00:00.000Z')
  })

  it('is null when retention is off or invalid', () => {
    expect(retentionCutoff(now, 0)).toBeNull()
    expect(retentionCutoff(now, -5)).toBeNull()
    expect(retentionCutoff(now, Number.NaN)).toBeNull()
  })
})
