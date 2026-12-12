import { NextResponse } from 'next/server'
import { getGoogleBusinessProfileReviews } from '../../../lib/googleBusinessProfileReviews'

export const dynamic = 'force-dynamic'

const cacheHeaders = { 'Cache-Control': 'public, s-maxage=900, stale-while-revalidate=3600' }

export async function GET() {
  try {
    const data = await getGoogleBusinessProfileReviews()
    return NextResponse.json({ data }, { headers: cacheHeaders })
  } catch (error) {
    console.error('[google-reviews] Business Profile request unavailable', error instanceof Error ? error.message : 'Unknown error')
    return NextResponse.json({ data: null }, { headers: { 'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=300' } })
  }
}