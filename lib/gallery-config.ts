import { apiBaseUrl } from './api'

export type GalleryConfig = { showCuratedArtworks: boolean }

export const defaultGalleryConfig: GalleryConfig = { showCuratedArtworks: false }
const publicDataRevalidateSeconds = 30

export async function getGalleryConfig(): Promise<GalleryConfig> {
  const response = await fetch(`${apiBaseUrl}/api/site-settings/gallery`, { next: { revalidate: publicDataRevalidateSeconds } })
  if (!response.ok) {
    if (response.status === 404) return defaultGalleryConfig
    throw new Error(`Gallery configuration could not be loaded (${response.status}).`)
  }
  const payload: unknown = await response.json()
  if (
    payload
    && typeof payload === 'object'
    && 'config' in payload
    && payload.config
    && typeof payload.config === 'object'
    && 'showCuratedArtworks' in payload.config
    && typeof payload.config.showCuratedArtworks === 'boolean'
  ) return { showCuratedArtworks: payload.config.showCuratedArtworks }
  throw new Error('Gallery configuration returned an invalid response.')
}
