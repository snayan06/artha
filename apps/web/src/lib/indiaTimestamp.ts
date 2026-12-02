const options = { timeZone: 'Asia/Kolkata' } as const
const day = new Intl.DateTimeFormat('en-IN', {...options, day:'numeric', month:'short', year:'numeric'})
const clock = new Intl.DateTimeFormat('en-IN', {...options, hour:'numeric', minute:'2-digit', hour12:true})

/** A date-only purchase or import has no known clock time. Never invent midnight/noon. */
export function indiaTimestamp(raw?: string) {
  if (!raw || !/T\d{2}:\d{2}.*(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw)) return null
  const value = new Date(raw)
  if (!Number.isFinite(value.getTime())) return null
  const date = day.format(value), time = clock.format(value)
  return { date, time, full: `${date}, ${time} IST` }
}
