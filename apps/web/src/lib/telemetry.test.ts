import { describe, expect, it } from 'vitest'
import { sanitizeTelemetryEvent } from './telemetry'

describe('sanitizeTelemetryEvent', () => {
  it('removes authentication codes, query parameters and fragments', () => {
    expect(sanitizeTelemetryEvent({
      type: 'pageview' as const,
      url: '/?code=private-code#access_token=private-token'
    })).toEqual({
      type: 'pageview',
      url: window.location.origin+'/'
    })
  })

  it('preserves the route needed for aggregate performance reporting', () => {
    expect(sanitizeTelemetryEvent({
      type: 'vital' as const,
      url: '/assistant?conversation=private'
    })).toEqual({
      type: 'vital',
      url: window.location.origin+'/assistant'
    })
  })

  it('drops malformed event URLs', () => {
    expect(sanitizeTelemetryEvent({ type: 'pageview' as const, url: 'http://[' })).toBeNull()
  })
  it.each(['/transactions/private-id','https://unrelated.test/money','/unknown/person@example.test'])('drops arbitrary paths and external hosts: %s', url => {
    expect(sanitizeTelemetryEvent({ type:'pageview', url })).toBeNull()
  })
})
