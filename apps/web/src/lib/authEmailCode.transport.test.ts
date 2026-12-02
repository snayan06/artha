import { createClient } from '@supabase/supabase-js'
import { describe, expect, it, vi } from 'vitest'
import { confirmEmailCode, INVALID_EMAIL_CODE, requestEmailCode } from './authEmailCode'

describe('email code HTTP contract', () => {
  it('uses the installed SDK to issue email and verify the existing owner; no real mail or ledger requests', async () => {
    const user = {id: '00000000-0000-4000-8000-000000000123', aud:'authenticated', email:'fixture@example.invalid', app_metadata:{}, user_metadata:{}, created_at:'2026-01-01T00:00:00Z'}
    const seen: Array<{url:URL; method: string; body: Record<string, unknown>}> = []
    const fetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
      const endpoint = new URL(String(url))
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string,unknown>
      seen.push({url:endpoint, method:init?.method ?? '', body})
      if (endpoint.origin !== 'https://fixture.example.invalid') throw Error('Unexpected origin')
      if (endpoint.pathname === '/auth/v1/otp') return Response.json({})
      if (endpoint.pathname !== '/auth/v1/verify') throw Error('Unexpected endpoint')
      if (body.token !== '00123456') return Response.json({code:'otp_expired', msg:'private provider detail'}, {status:403})
      return Response.json({access_token:'fixture-access-token',refresh_token:'fixture-refresh-token',token_type:'bearer',expires_in:3600,user})
    })
    const client = createClient('https://fixture.example.invalid','public-fixture-key',{
      global:{fetch},
      auth:{autoRefreshToken:false, persistSession:false, detectSessionInUrl:false,flowType:'pkce',storageKey:'email-code-transport-fixture'}
    })
    await requestEmailCode(client.auth,' fixture@example.invalid ','https://app.example.invalid')
    expect((await client.auth.getSession()).data.session).toBeNull()
    await expect(confirmEmailCode(client.auth,'fixture@example.invalid','short')).rejects.toThrow(INVALID_EMAIL_CODE)
    await expect(confirmEmailCode(client.auth,'fixture@example.invalid','000001')).rejects.toThrow(INVALID_EMAIL_CODE)
    await confirmEmailCode(client.auth,'fixture@example.invalid','00 123-456')
    expect((await client.auth.getSession()).data.session?.user.id).toBe(user.id)
    expect(seen.map(x=>[x.method,x.url.pathname])).toEqual([['POST','/auth/v1/otp'],['POST','/auth/v1/verify'],['POST','/auth/v1/verify']])
    expect(seen[0].body).toMatchObject({email:'fixture@example.invalid',create_user:true})
    expect(seen[0].url.searchParams.get('redirect_to')).toBe('https://app.example.invalid')
    expect(seen[2].body).toMatchObject({email:'fixture@example.invalid',type:'email',token:'00123456'})
  })
})
