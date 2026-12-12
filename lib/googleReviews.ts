import { SITE_ADDRESS_DISPLAY, SITE_NAME } from './siteConfig'

export type GoogleReview = {
  id: string
  rating: number
  text: string
  author: string
  authorUrl?: string
  photoUrl?: string
  published: string
  googleMapsUri: string
  ownerReply?: string
  ownerReplyPublished?: string
}

export type GoogleReviewsData = {
  rating: number | null
  reviewCount: number | null
  placeName: string
  googleMapsUri: string
  reviews: GoogleReview[]
}

export function getGoogleReviewUrl() {
  return process.env.NEXT_PUBLIC_GOOGLE_REVIEW_URL?.trim() || googleMapsSearchUrl()
}

export function getGoogleReviewFallbackUrl() {
  return googleMapsSearchUrl()
}

export function getGoogleMapsProfileUrl() {
  return process.env.NEXT_PUBLIC_GOOGLE_MAPS_URL?.trim() || googleMapsSearchUrl()
}

function googleMapsSearchUrl() {
  const query = encodeURIComponent(`${SITE_NAME}, ${SITE_ADDRESS_DISPLAY}`)
  return `https://www.google.com/maps/search/?api=1&query=${query}`
}
