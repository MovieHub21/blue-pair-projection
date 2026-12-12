import { timingSafeEqual } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { createSupabaseServerClient } from '../../../../../lib/supabase/server'
import { getGoogleBusinessOAuthConfig, storeGoogleBusinessRefreshToken } from '../../../../../lib/googleBusinessProfileReviews'

const STAFF_ROLES = new Set(['super_admin', 'manager'])
const STATE_COOKIE = 'google_business_oauth_state'

function redirect(request: NextRequest, result: string) {
  const response = NextResponse.redirect(new URL(`/admin?googleReviews=${encodeURIComponent(result)}`, request.url))
  response.cookies.delete(STATE_COOKIE)
  return response
}

export async function GET(request: NextRequest) {
  const stateCookie = request.cookies.get(STATE_COOKIE)?.value || ''
  const params = request.nextUrl.searchParams
  const state = params.get('state') || ''
  if (!stateCookie || !state || stateCookie.length !== state.length || !timingSafeEqual(Buffer.from(stateCookie), Buffer.from(state))) {
    return redirect(request, 'authorization-failed')
  }
  if (params.has('error')) return redirect(request, 'authorization-failed')

  const server = createSupabaseServerClient()
  const { data: { user } } = await server.auth.getUser()
  if (!user) return redirect(request, 'admin-session-expired')
  const { data: roles, error: rolesError } = await server.from('user_roles').select('role').eq('user_id', user.id)
  if (rolesError || !(roles ?? []).some((row: any) => STAFF_ROLES.has(row.role))) return redirect(request, 'admin-access-required')

  const config = getGoogleBusinessOAuthConfig()
  const code = params.get('code')
  if (!config || !code) return redirect(request, 'authorization-failed')

  try {
    const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: config.clientId,
        client_secret: config.clientSecret,
        redirect_uri: config.redirectUri,
        grant_type: 'authorization_code',
      }),
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
    })
    if (!tokenResponse.ok) return redirect(request, 'authorization-failed')
    const tokenData = await tokenResponse.json()
    if (typeof tokenData.refresh_token !== 'string' || !tokenData.refresh_token) return redirect(request, 'refresh-token-not-issued')
    await storeGoogleBusinessRefreshToken(tokenData.refresh_token)
    return redirect(request, 'connected')
  } catch (error) {
    console.error('[google-business-oauth] Callback failed', error instanceof Error ? error.message : 'Unknown error')
    return redirect(request, 'token-storage-failed')
  }
}