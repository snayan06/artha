import {expect,it} from 'vitest'
import {indiaTimestamp} from './indiaTimestamp'
it('labels actual instants in India, including when the date rolls over',()=>{
  expect(indiaTimestamp('2026-12-01T18:35:00Z')?.full).toMatch(/2 Dec 2026, 12:05\s*am IST/i)
  expect(indiaTimestamp('2026-12-02T12:34:00+05:30')?.time).toMatch(/12:34\s*pm/i)
})
it('does not invent an hour for a date, missing data or an unknown timezone',()=>{
  for(const t of [undefined,'2026-12-02','','unknown','2026-12-02T12:00:00'])expect(indiaTimestamp(t)).toBeNull()
})
