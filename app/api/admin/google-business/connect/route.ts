import { randomBytes } from 'node:crypto'
import { NextResponse } from 'next/server'
import { createSupabaseServerClient } from '../../../../../lib/supabase/server'
import { getGoogleBusinessOAuthConfig, getMissingGoogleBusinessConfig } from '../../../../../lib/googleBusinessProfileReviews'

const STAFF_ROLES = new Set(['super_admin', 'manager'])
const STATE_COOKIE = 'google_business_oauth_state'

export async function GET(request: Request) {
  const server = createSupabaseServerClient()
  const { data: { user } } = await server.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Sign in to the admin portal before connecting Google reviews.' }, { status: 401 })
  const { data: roles, error: rolesError } = await server.from('user_roles').select('role').eq('user_id', user.id)
  if (rolesError) return NextResponse.json({ error: 'Could not verify admin access.' }, { status: 500 })
  if (!(roles ?? []).some((row: any) => STAFF_ROLES.has(row.role))) return NextResponse.json({ error: 'Admin access is required.' }, { status: 403 })

  const config = getGoogleBusinessOAuthConfig()
  if (!config) {
    return NextResponse.json({ error: 'Google Business Profile OAuth is not configured.', missing: getMissingGoogleBusinessConfig().filter((name) => name !== 'GOOGLE_BUSINESS_PROFILE_LOCATION_ID') }, { status: 503 })
  }

  const state = randomBytes(32).toString('base64url')
  const authorizationUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth')
  authorizationUrl.searchParams.set('client_id', config.clientId)
  authorizationUrl.searchParams.set('redirect_uri', config.redirectUri)
  authorizationUrl.searchParams.set('response_type', 'code')
  authorizationUrl.searchParams.set('scope', 'https://www.googleapis.com/auth/business.manage')
  authorizationUrl.searchParams.set('access_type', 'offline')
  authorizationUrl.searchParams.set('prompt', 'consent')
  authorizationUrl.searchParams.set('include_granted_scopes', 'true')
  authorizationUrl.searchParams.set('state', state)

  const response = NextResponse.redirect(authorizationUrl)
  response.cookies.set(STATE_COOKIE, state, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/api/admin/google-business/callback',
    maxAge: 10 * 60,
  })
  return response
}
