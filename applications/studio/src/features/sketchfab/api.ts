import { abortable } from '../assetSources/download'
import { SignInRequiredError } from '../assetSources/types'

// Sketchfab's Data API v3 (https://api.sketchfab.com/v3, documented at sketchfab.com/developers/data-api/v3) and
// its Download API (sketchfab.com/developers/download-api). Searching, a model's details, the categories and the
// licenses are public; a download needs the user's own account, so it is asked with their API token
// (`Authorization: Token …`), as Sketchfab's own Blender add-on does. The API answers any origin
// (Access-Control-Allow-Origin mirrors the page's, `authorization` is an allowed header), so the Studio page reads
// it directly; only the two calls that carry the token are preflighted.
//
// What a download hands back is a short-lived signed link (about five minutes) to a ZIP of the model: it is fetched
// at once, without the token, and never kept (archive.ts reads the ZIP).

export const SKETCHFAB_API = 'https://api.sketchfab.com/v3'
export const SKETCHFAB_SITE = 'https://sketchfab.com'
/** Where a signed-in user finds their API token (Settings ▸ Password & API). */
export const SKETCHFAB_TOKEN_PAGE = 'https://sketchfab.com/settings/password'

/** The most results Sketchfab returns per search page. */
export const SEARCH_PAGE = 24

export interface SfImage {
  url: string
  width: number
  height: number
  size?: number
}

export interface SfUser {
  username: string
  displayName?: string
  profileUrl?: string
  account?: string
}

/** One version of a model's download, as a search lists it (each `archives` entry; several with archives_flavours). */
export interface SfArchive {
  type?: string
  /** Bytes. */
  size?: number
  textureCount?: number | null
  /** The largest texture's side, in pixels (0 or null: none). */
  textureMaxResolution?: number | null
  faceCount?: number | null
  vertexCount?: number | null
}

export type SfArchiveType = 'gltf' | 'glb' | 'usdz' | 'source'
export type SfArchives = Partial<Record<SfArchiveType, SfArchive | SfArchive[]>>

/** A license as a search result names it (`uid` and `label`), or as /models and /licenses give it in full. */
export interface SfLicense {
  uid?: string
  uri?: string
  slug?: string
  label?: string
  fullName?: string
  url?: string
  requirements?: string
}

/** A model as /search lists it, and (with more fields) as /models/{uid} describes it. */
export interface SfModel {
  uid: string
  name?: string
  description?: string | null
  viewerUrl?: string
  publishedAt?: string
  likeCount?: number
  viewCount?: number
  downloadCount?: number
  animationCount?: number
  faceCount?: number
  vertexCount?: number
  textureCount?: number
  materialCount?: number
  pbrType?: string | null
  isDownloadable?: boolean
  isAgeRestricted?: boolean
  tags?: { name?: string; slug?: string }[]
  categories?: { name?: string; slug?: string; uid?: string }[]
  license?: SfLicense | string | null
  user?: SfUser
  thumbnails?: { images?: SfImage[] }
  /** Search results only (Sketchfab's model details carry none). */
  archives?: SfArchives
}

export interface SfSearchPage {
  results: SfModel[]
  next: string | null
}

export interface SfCategory {
  uid?: string
  name: string
  slug: string
}

/** One link of a download: a signed URL, its size, and how many seconds it stays valid. */
export interface SfDownloadLink {
  url: string
  size?: number
  expires?: number
}

/** What /models/{uid}/download answers: a link per archive type it offers (glTF, GLB, USDZ, the source). */
export type SfDownloadLinks = Partial<Record<SfArchiveType, SfDownloadLink | SfDownloadLink[]>>

export type SfSort = '-likeCount' | '-viewCount' | '-publishedAt'

export interface SfSearchParams {
  q?: string
  /** A category slug. */
  category?: string
  /** One license slug (Sketchfab takes only one). */
  license?: string
  /** Absent: relevance. */
  sortBy?: SfSort
  maxFaceCount?: number
  animated?: boolean
  /** The first result (a plain offset), and how many (at most SEARCH_PAGE). */
  cursor: number
  count: number
}

type Fetch = (input: string, init?: RequestInit) => Promise<Response>

/** A request that failed, with what to tell the user. */
export class SketchfabError extends Error {
  constructor(message: string, readonly status?: number) { super(message); this.name = 'SketchfabError' }
}

export const SKETCHFAB_ID = 'sketchfab'

/** The search URL for `p`: downloadable models only, every archive version listed (for the variant sizes). */
export function searchUrl(p: SfSearchParams): string {
  const q = new URLSearchParams({ type: 'models', downloadable: 'true', archives_flavours: 'true' })
  if (p.q?.trim()) q.set('q', p.q.trim().slice(0, 200))
  if (p.category) q.set('categories', p.category)
  if (p.license) q.set('license', p.license)
  if (p.sortBy) q.set('sort_by', p.sortBy)
  if (p.maxFaceCount) q.set('max_face_count', String(Math.round(p.maxFaceCount)))
  if (p.animated !== undefined) q.set('animated', String(p.animated))
  q.set('count', String(Math.max(1, Math.min(SEARCH_PAGE, Math.round(p.count)))))
  if (p.cursor > 0) q.set('cursor', String(Math.round(p.cursor)))
  return `${SKETCHFAB_API}/search?${q}`
}

/**
 * The API, with what does not change in a session kept: the categories and the licenses (one request each). Search
 * pages are not kept here; the source keeps what it needs of them.
 */
export class SketchfabApi {
  private readonly cache = new Map<string, Promise<unknown>>()

  constructor(private readonly fetchFn: Fetch = (input, init) => fetch(input, init)) {}

  search(params: SfSearchParams, signal?: AbortSignal): Promise<SfSearchPage> {
    return this.get(searchUrl(params), signal).then(body => {
      const b = body as { results?: unknown; next?: unknown }
      return { results: Array.isArray(b.results) ? b.results.filter(isModel) : [], next: typeof b.next === 'string' ? b.next : null }
    })
  }

  model(uid: string, signal?: AbortSignal): Promise<SfModel> {
    return abortable(this.cached(`${SKETCHFAB_API}/models/${encodeURIComponent(uid)}`), signal).then(m => {
      if (!isModel(m)) throw new SketchfabError('Sketchfab sent a model Studio cannot read.')
      return m
    })
  }

  categories(signal?: AbortSignal): Promise<SfCategory[]> {
    return abortable(this.cached(`${SKETCHFAB_API}/categories`), signal).then(b => listOf(b).filter(
      (c): c is SfCategory => !!c && typeof (c as SfCategory).slug === 'string' && typeof (c as SfCategory).name === 'string'))
  }

  licenses(signal?: AbortSignal): Promise<SfLicense[]> {
    return abortable(this.cached(`${SKETCHFAB_API}/licenses`), signal).then(b => listOf(b).filter(
      (l): l is SfLicense => !!l && typeof (l as SfLicense).slug === 'string'))
  }

  /** Who `token` belongs to. A refused token rejects with SignInRequiredError('rejected'). */
  async me(token: string, signal?: AbortSignal): Promise<SfUser> {
    const body = await this.get(`${SKETCHFAB_API}/me`, signal, token) as Partial<SfUser>
    if (typeof body?.username !== 'string') throw new SketchfabError('Sketchfab did not say whose token this is.')
    return { username: body.username, displayName: body.displayName, profileUrl: body.profileUrl, account: body.account }
  }

  /** The signed links of a download of `uid`. A refused token rejects with SignInRequiredError('rejected'). */
  async downloadLinks(uid: string, token: string, signal?: AbortSignal): Promise<SfDownloadLinks> {
    return await this.get(`${SKETCHFAB_API}/models/${encodeURIComponent(uid)}/download`, signal, token) as SfDownloadLinks
  }

  private cached(url: string): Promise<unknown> {
    let p = this.cache.get(url)
    if (!p) {
      // Fetched without the caller's signal: one caller giving up must not fail the request for the others.
      p = this.get(url)
      this.cache.set(url, p)
      p.catch(() => this.cache.delete(url))
    }
    return p
  }

  private async get(url: string, signal?: AbortSignal, token?: string): Promise<unknown> {
    let res: Response
    try {
      res = await this.fetchFn(url, {
        signal,
        credentials: 'omit',
        ...(token ? { headers: { Authorization: `Token ${token}` } } : {}),
      })
    } catch (e) {
      if ((e as Error)?.name === 'AbortError') throw e
      throw new SketchfabError('Sketchfab could not be reached. Check the connection and try again.')
    }
    if (token && (res.status === 401 || res.status === 403)) {
      // A 403 on a download can also be a model its author no longer lets anyone download.
      const detail = await res.json().then(b => (b as { detail?: unknown })?.detail, () => undefined)
      if (res.status === 403 && typeof detail === 'string' && !/token|credential|authenticat/i.test(detail))
        throw new SketchfabError(`Sketchfab refused the download: ${detail}`, res.status)
      throw new SignInRequiredError(SKETCHFAB_ID, 'rejected', 'Sketchfab refused the API token. Sign in again.')
    }
    if (res.status === 429) throw new SketchfabError('Sketchfab is asking Studio to slow down. Wait a minute and try again.', 429)
    if (res.status === 400 && token) throw new SketchfabError('Sketchfab says this model cannot be downloaded.', 400)
    if (!res.ok) throw new SketchfabError(`Sketchfab answered ${res.status}${res.statusText ? ` ${res.statusText}` : ''}.`, res.status)
    return res.json()
  }
}

const isModel = (m: unknown): m is SfModel => !!m && typeof (m as SfModel).uid === 'string' && /^[0-9a-f]{32}$/i.test((m as SfModel).uid)

const listOf = (body: unknown): unknown[] => {
  const r = (body as { results?: unknown })?.results
  return Array.isArray(r) ? r : Array.isArray(body) ? body : []
}
