import { describe, expect, it } from 'vitest'
import { snapshotInstant } from './balanceSnapshotTime'

describe('balance snapshots use an elapsed instant on the selected India day', () => {
  const justAfterMidnight = new Date('2027-01-04T18:31:00Z')
  it('can save at 00:01 India time without pretending noon has happened', () => {
    expect(snapshotInstant('2027-01-05', justAfterMidnight)).toBe(justAfterMidnight.toISOString())
  })
  it('preserves the previous behavior for past days', () => {
    expect(snapshotInstant('2027-01-04', justAfterMidnight)).toBe('2027-01-04T06:30:00.000Z')
  })
  it.each(['2027-01-06','2026-02-31',''])('rejects future or invalid day %s', day => {
    expect(() => snapshotInstant(day, justAfterMidnight)).toThrow(/earlier balance date/)
  })
})
