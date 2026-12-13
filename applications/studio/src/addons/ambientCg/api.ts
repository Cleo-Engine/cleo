import { SourceUnavailableError } from '../api'

// ambientCG's API v3 (https://ambientcg.com/api/v3, documented at docs.ambientcg.com/api): the catalogue, paged on
// the server (`limit` up to 500, `offset`, the count in `totalResults`), one asset by `id`, and the categories. Each
// asset lists its downloads, one ZIP per variant ('2K-JPG'), at ambientcg.com/get?file=…, which redirects to a
// signed link on acg-download.struffelproductions.com.
//
// Neither the API nor the download link sends CORS headers, so a page cannot read them: every request goes through
// the addon's fetch, which the desktop app answers for the hosts the manifest declares (AddonContext.fetch). The API
// is one person's work and asks to be used gently: one request at a time, nothing fetched that is not shown.

export const AMBIENTCG_SITE = 'https://ambientcg.com'
export const AMBIENTCG_API = `${AMBIENTCG_SITE}/api/v3`

export type AcgType = 'material' | 'hdri' | '3d-model'
export type AcgSort = 'popular' | 'latest' | 'downloads' | 'alphabet'

/** One download of an asset: a ZIP of one variant. */
export interface AcgDownload {
  /** The variant: '2K-JPG' (a material), '2K' (an HDRI), 'SQ-1K-JPG' (a model). */
  attributes: string
  extension: string
  url: string
  /** Bytes. */
  size: number
}

export interface AcgAsset {
  id: string
  title?: string
  type?: string
  tags?: string[]
  url?: string
  downloads?: AcgDownload[]
  /** Square renders by size and format: '256-PNG' → URL. */
  thumbnails?: Record<string, string>
  /** Centimetres; 0 when not known. */
  dimensions?: { width?: number; height?: number; depth?: number }
  /** The maps a material or model comes with: 'color', 'normal', 'ambient-occlusion'… */
  maps?: string[]
  /** How it was made: 'surface-photogrammetry', 'hdri-bracketed-panorama'… */
  technique?: string
  /** 'YYYY-MM-DD'. */
  releaseDate?: string
  downloadStatistics?: { total?: number; lastMonth?: number; lastWeek?: number; lastDay?: number }
}

export interface AcgPage {
  totalResults: number
  assets: AcgAsset[]
}

export interface AcgCategory {
  id: string
  title: string
  /** The asset type it groups ('material', 'hdri', '3d-model', and others Studio does not take). */
  type: string
  numberOfAssets: number
}

export interface AcgSearch {
  type: AcgType
  q?: string
  category?: string
  sort?: AcgSort
  limit: number
  offset: number
}

/** What a grid card needs; a list asks for no more. */
const LIST_FIELDS = 'title,tags,thumbnails,releaseDate,downloadStatistics'
/** What the detail pane and a download need. */
const ASSET_FIELDS = 'title,type,tags,url,downloads,thumbnails,dimensions,maps,technique,releaseDate,downloadStatistics'

type Fetch = (url: string, init?: { signal?: AbortSignal; headers?: Record<string, string> }) => Promise<Response>

export class AmbientCgApi {
  private categoryList: Promise<AcgCategory[]> | null = null

  constructor(private readonly fetchFn: Fetch = (url, init) => fetch(url, init)) {}

  private async get<T>(path: string, params: Record<string, string | number | undefined>, signal?: AbortSignal): Promise<T> {
    const query = new URLSearchParams()
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') query.set(k, String(v))
    const text = query.toString()
    const url = `${AMBIENTCG_API}/${path}${text ? `?${text}` : ''}`
    let res: Response
    try {
      res = await this.fetchFn(url, { signal, headers: { Accept: 'application/json' } })
    } catch (e) {
      if ((e as Error)?.name === 'AbortError' || e instanceof SourceUnavailableError) throw e
      throw new Error('ambientCG could not be reached. Check the connection and try again.')
    }
    if (res.status === 429) throw new Error('ambientCG asks Studio to slow down. Wait a minute and try again.')
    if (!res.ok) throw new Error(`ambientCG answered ${res.status}. Try again later.`)
    try {
      return await res.json() as T
    } catch {
      throw new Error('ambientCG sent an answer Studio cannot read. Try again later.')
    }
  }

  /** A page of the catalogue. */
  async assets(search: AcgSearch, signal?: AbortSignal): Promise<AcgPage> {
    const page = await this.get<Partial<AcgPage>>('assets', {
      type: search.type, q: search.q?.trim(), category: search.category, sort: search.sort ?? 'popular',
      limit: search.limit, offset: search.offset, include: LIST_FIELDS,
    }, signal)
    return { totalResults: Number(page.totalResults) || 0, assets: Array.isArray(page.assets) ? page.assets : [] }
  }

  /** One asset, with its downloads. */
  async asset(id: string, signal?: AbortSignal): Promise<AcgAsset> {
    const page = await this.get<Partial<AcgPage>>('assets', { id, limit: 1, include: ASSET_FIELDS }, signal)
    const found = Array.isArray(page.assets) ? page.assets.find(a => a.id?.toLowerCase() === id.toLowerCase()) : undefined
    if (!found) throw new Error(`ambientCG has no asset ${id}.`)
    return found
  }

  /** Every category of every type, asked once (a failure is asked again next time). */
  categories(signal?: AbortSignal): Promise<AcgCategory[]> {
    if (!this.categoryList) {
      this.categoryList = this.get<unknown>('categories', {}, signal)
        .then(list => (Array.isArray(list) ? list as AcgCategory[] : []))
      this.categoryList.catch(() => { this.categoryList = null })
    }
    return this.categoryList
  }
}
