/** Date-only bank snapshots use India time. Never send a future time for today. */
export function snapshotInstant(day: string, now = new Date()): string {
  const start = Date.parse(day + 'T00:00:00+05:30')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(start)
    || new Date(start + 19_800_000).toISOString().slice(0,10) !== day || start > now.getTime()) {
    throw new Error('Choose today or an earlier balance date.')
  }
  return new Date(Math.min(start + 12 * 3_600_000, now.getTime())).toISOString()
}
