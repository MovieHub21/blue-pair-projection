import { NextResponse } from 'next/server'
import { createSupabaseServerClient } from '../../../../../lib/supabase/server'
import { getGoogleBusinessProfileLocations } from '../../../../../lib/googleBusinessProfileReviews'

const STAFF_ROLES = new Set(['super_admin', 'manager'])

export async function GET() {
  const server = createSupabaseServerClient()
  const { data: { user } } = await server.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Sign in to the admin portal first.' }, { status: 401 })
  const { data: roles, error: rolesError } = await server.from('user_roles').select('role').eq('user_id', user.id)
  if (rolesError) return NextResponse.json({ error: 'Could not verify admin access.' }, { status: 500 })
  if (!(roles ?? []).some((row: any) => STAFF_ROLES.has(row.role))) return NextResponse.json({ error: 'Admin access is required.' }, { status: 403 })

  try {
    const locations = await getGoogleBusinessProfileLocations()
    return NextResponse.json({ locations }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    console.error('[google-business-locations] Lookup failed', error instanceof Error ? error.message : 'Unknown error')
    return NextResponse.json({ error: 'Could not list Business Profile locations. Check the Google OAuth authorization and Business Information API access.' }, { status: 502 })
  }
}