import 'server-only'
import { createSupabaseAdminClient } from './supabase/admin'
import { getGoogleMapsProfileUrl, type GoogleReview, type GoogleReviewsData } from './googleReviews'
import { SITE_NAME } from './siteConfig'

type OAuthConfig = { clientId: string; clientSecret: string; redirectUri: string; locationId: string }
type CachedReviews = { data: GoogleReviewsData; freshUntil: number; staleUntil: number }

let cachedReviews: CachedReviews | null = null
let cachedAccessToken: { value: string; expiresAt: number } | null = null
const REVIEWS_URL = 'https://businessprofilereviews.googleapis.com/v1alpha'
const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const VAULT_RPC = 'get_google_business_refresh_token'

export function getGoogleBusinessOAuthConfig(): OAuthConfig | null {
  const clientId = process.env.GOOGLE_BUSINESS_PROFILE_CLIENT_ID?.trim() || process.env.GOOGLE_CLIENT_ID?.trim() || ''
  const clientSecret = process.env.GOOGLE_BUSINESS_PROFILE_CLIENT_SECRET?.trim() || process.env.GOOGLE_CLIENT_SECRET?.trim() || ''
  const redirectUri = process.env.GOOGLE_BUSINESS_PROFILE_REDIRECT_URI?.trim() || ''
  const locationId = process.env.GOOGLE_BUSINESS_PROFILE_LOCATION_ID?.trim() || ''
  if (!clientId || !clientSecret || !redirectUri) return null
  return { clientId, clientSecret, redirectUri, locationId: locationId.replace(/^locations\//, '') }
}

export function getMissingGoogleBusinessConfig() {
  const missing: string[] = []
  if (!process.env.GOOGLE_BUSINESS_PROFILE_CLIENT_ID?.trim() && !process.env.GOOGLE_CLIENT_ID?.trim()) missing.push('GOOGLE_BUSINESS_PROFILE_CLIENT_ID')
  if (!process.env.GOOGLE_BUSINESS_PROFILE_CLIENT_SECRET?.trim() && !process.env.GOOGLE_CLIENT_SECRET?.trim()) missing.push('GOOGLE_BUSINESS_PROFILE_CLIENT_SECRET')
  if (!process.env.GOOGLE_BUSINESS_PROFILE_REDIRECT_URI?.trim()) missing.push('GOOGLE_BUSINESS_PROFILE_REDIRECT_URI')
  if (!process.env.GOOGLE_BUSINESS_PROFILE_LOCATION_ID?.trim()) missing.push('GOOGLE_BUSINESS_PROFILE_LOCATION_ID')
  return missing
}

export async function storeGoogleBusinessRefreshToken(refreshToken: string) {
  const admin = createSupabaseAdminClient()
  const { error } = await admin.rpc('store_google_business_refresh_token', { p_refresh_token: refreshToken })
  if (error) throw new Error('Could not store the Google authorization securely.')
}

async function getRefreshToken() {
  const admin = createSupabaseAdminClient()
  const { data, error } = await admin.rpc(VAULT_RPC)
  if (error) throw new Error('Google Business Profile has not been authorized yet.')
  const refreshToken = typeof data === 'string' ? data.trim() : ''
  if (!refreshToken) throw new Error('Google Business Profile has not been authorized yet.')
  return refreshToken
}

async function getAccessToken(forceRefresh = false) {
  if (!forceRefresh && cachedAccessToken && cachedAccessToken.expiresAt > Date.now() + 60_000) return cachedAccessToken.value
  const config = getGoogleBusinessOAuthConfig()
  if (!config) throw new Error('Google Business Profile integration is not configured.')
  const refreshToken = await getRefreshToken()
  const body = new URLSearchParams({
    client_id: config.clientId,
    client_secret: config.clientSecret,
    refresh_token: refreshToken,
    grant_type: 'refresh_token',
  })
  const response = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
    cache: 'no-store',
    signal: AbortSignal.timeout(10_000),
  })
  if (!response.ok) {
    cachedAccessToken = null
    throw new Error('Google authorization needs to be reconnected.')
  }
  const token = await response.json()
  if (typeof token.access_token !== 'string' || !token.access_token) throw new Error('Google did not return an access token.')
  cachedAccessToken = {
    value: token.access_token,
    expiresAt: Date.now() + Math.max(60, Number(token.expires_in) || 3600) * 1000,
  }
  return cachedAccessToken.value
}

async function authorizedGet(url: string, retry = true): Promise<any> {
  const accessToken = await getAccessToken()
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: 'no-store',
    signal: AbortSignal.timeout(10_000),
  })
  if (response.status === 401 && retry) {
    cachedAccessToken = null
    await getAccessToken(true)
    return authorizedGet(url, false)
  }
  if (!response.ok) throw new Error(`Google Business Profile returned ${response.status}.`)
  return response.json()
}

function formatDate(value?: string) {
  if (!value) return ''
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : new Intl.DateTimeFormat('en-NG', { dateStyle: 'medium' }).format(date)
}

async function fetchGoogleReviews(config: OAuthConfig): Promise<GoogleReviewsData> {
  const location = encodeURIComponent(config.locationId)
  const [list, summary] = await Promise.all([
    authorizedGet(`${REVIEWS_URL}/locations/${location}/reviews?pageSize=50&orderBy=updateTime%20desc`),
    authorizedGet(`${REVIEWS_URL}/locations/${location}/reviewSummary`),
  ])
  const mapsUrl = getGoogleMapsProfileUrl()
  const reviews: GoogleReview[] = (Array.isArray(list.reviews) ? list.reviews : [])
    .map((review: any, index: number) => {
      const reply = review.reviewReply
      return {
        id: String(review.reviewId || review.name || `${config.locationId}-${index}`),
        rating: Number(review.starRating) || 0,
        text: typeof review.comment === 'string' ? review.comment : '',
        author: review.reviewer?.displayName || 'Google user',
        photoUrl: review.reviewer?.profilePhotoUri || undefined,
        published: formatDate(review.createTime),
        googleMapsUri: mapsUrl,
        ownerReply: typeof reply?.comment === 'string' ? reply.comment : undefined,
        ownerReplyPublished: formatDate(reply?.updateTime) || undefined,
      }
    })
    .filter((review: GoogleReview) => review.rating >= 1 && review.rating <= 5)
  return {
    rating: typeof summary.averageRating === 'number' ? summary.averageRating : null,
    reviewCount: typeof summary.reviewCount === 'number' ? summary.reviewCount : Number(list.totalSize) || reviews.length,
    placeName: SITE_NAME,
    googleMapsUri: mapsUrl,
    reviews,
  }
}

export async function getGoogleBusinessProfileLocations() {
  const locations: { name: string; locationId: string; title: string; placeId?: string }[] = []
  let pageToken: string | undefined
  do {
    const url = new URL('https://mybusinessbusinessinformation.googleapis.com/v1/accounts/-/locations')
    url.searchParams.set('readMask', 'name,title,metadata.place_id')
    url.searchParams.set('pageSize', '100')
    if (pageToken) url.searchParams.set('pageToken', pageToken)
    const response = await authorizedGet(url.toString())
    for (const location of Array.isArray(response.locations) ? response.locations : []) {
      const name = String(location.name || '')
      const locationId = name.startsWith('locations/') ? name.slice('locations/'.length) : ''
      if (!locationId) continue
      locations.push({
        name,
        locationId,
        title: String(location.title || ''),
        placeId: typeof location.metadata?.placeId === 'string' ? location.metadata.placeId : undefined,
      })
    }
    pageToken = typeof response.nextPageToken === 'string' ? response.nextPageToken : undefined
  } while (pageToken)
  return locations
}

export async function getGoogleBusinessProfileReviews(): Promise<GoogleReviewsData> {
  const now = Date.now()
  if (cachedReviews && cachedReviews.freshUntil > now) return cachedReviews.data
  const config = getGoogleBusinessOAuthConfig()
  if (!config || !config.locationId) {
    if (cachedReviews && cachedReviews.staleUntil > now) return cachedReviews.data
    const missing = getMissingGoogleBusinessConfig()
    throw new Error(missing.length
      ? `Google Business Profile integration is not configured; missing ${missing.join(', ')}.`
      : 'Google Business Profile integration is not configured.')
  }
  try {
    const data = await fetchGoogleReviews(config)
    cachedReviews = { data, freshUntil: now + 15 * 60_000, staleUntil: now + 24 * 60 * 60_000 }
    return data
  } catch (error) {
    if (cachedReviews && cachedReviews.staleUntil > now) return cachedReviews.data
    throw error
  }
}
