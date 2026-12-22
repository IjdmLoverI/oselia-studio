/** The date before which demo data must be deleted, or null when retention is switched off. */
export function retentionCutoff(now: Date, hours: number): Date | null {
  if (!Number.isFinite(hours) || hours <= 0) return null
  return new Date(now.getTime() - hours * 3_600_000)
}
