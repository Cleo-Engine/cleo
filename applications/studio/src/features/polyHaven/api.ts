// Poly Haven's public API (https://api.polyhaven.com, documented at github.com/Poly-Haven/Public-API). Free, no key,
// commercial use allowed; every host sends `Access-Control-Allow-Origin: *`, so the editor page reads it directly.
//
// Its terms ask that calls name the software making them: a browser page sends its own origin as the Referer, and
// the desktop app sets a User-Agent for Poly Haven's hosts (app-kit/desktop/main.js). No custom request header is
// sent from here, which also keeps every request free of a CORS preflight.

export const POLY_HAVEN_API = 'https://api.polyhaven.com'
export const POLY_HAVEN_SITE = 'https://polyhaven.com'

/** Poly Haven's three asset types, as its API names them. */
export type PhType = 'models' | 'textures' | 'hdris'

/** One asset as /assets and /info return it (the fields the editor reads). */
export interface PhAsset {
  name: string
  /** 0 HDRI, 1 texture, 2 model. */
  type: number
  description?: string
  categories?: string[]
  tags?: string[]
  /** Name to role ('All', 'Photography', 'Processing'). */
  authors?: Record<string, string>
  /** Epoch seconds. */
  date_published?: number
  download_count?: number
  max_resolution?: [number, number]
  thumbnail_url?: string
  img_version?: string
  /** Models: triangles' worth of polygons. */
  polycount?: number
  /** Models: size in mm (x, y, z); textures: the area one repeat covers, in mm (x, y). */
  dimensions?: number[]
  /** HDRIs: the dynamic range captured, in EV. */
  evs_cap?: number
  /** HDRIs: Kelvin. */
  whitebalance?: number | null
}

/** A downloadable file. A model's or texture's container file lists the files it needs beside it in `include`. */
export interface PhFile {
  url: string
  size: number
  md5?: string
  include?: Record<string, PhFile>
}

/** /files/<id>: per map or container, per resolution, per format. */
export type PhFiles = Record<string, Record<string, Record<string, PhFile>> | PhFile | undefined>

type Fetch = (input: string, init?: RequestInit) => Promise<Response>

/** A request that failed, with what to tell the user. */
export class PolyHavenError extends Error {
  constructor(message: string, readonly status?: number) { super(message); this.name = 'PolyHavenError' }
}

/** Rejects with an AbortError as soon as `signal` aborts, otherwise settles as `promise` does. */
export function abortable<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise
  if (signal.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'))
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new DOMException('Aborted', 'AbortError'))
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      v => { signal.removeEventListener('abort', onAbort); resolve(v) },
      e => { signal.removeEventListener('abort', onAbort); reject(e) },
    )
  })
}

/**
 * The API, with what it has read kept for the session: the whole catalogue of a type is one request (a megabyte or
 * so), and the browser filters and sorts it locally, so typing in the search box costs no request.
 */
export class PolyHavenApi {
  private readonly cache = new Map<string, Promise<unknown>>()

  constructor(private readonly fetchFn: Fetch = (input, init) => fetch(input, init)) {}

  /** Every asset of `type`, by slug. */
  assets(type: PhType, signal?: AbortSignal): Promise<Record<string, PhAsset>> {
    return abortable(this.cached(`/assets?type=${type}`), signal) as Promise<Record<string, PhAsset>>
  }

  /** Category name to how many assets of `type` it holds (with an `all` entry). */
  categories(type: PhType, signal?: AbortSignal): Promise<Record<string, number>> {
    return abortable(this.cached(`/categories/${type}`), signal) as Promise<Record<string, number>>
  }

  /** One asset's file tree. */
  files(id: string, signal?: AbortSignal): Promise<PhFiles> {
    return abortable(this.cached(`/files/${encodeURIComponent(id)}`), signal) as Promise<PhFiles>
  }

  /** One asset. */
  info(id: string, signal?: AbortSignal): Promise<PhAsset> {
    return abortable(this.cached(`/info/${encodeURIComponent(id)}`), signal) as Promise<PhAsset>
  }

  /**
   * Slugs ranked by Poly Haven's own search (meaning as well as words), best first. Not cached: it is only asked
   * once per finished query, and a failure just leaves the local filter's order.
   */
  async search(query: string, type: PhType, signal?: AbortSignal): Promise<string[]> {
    const q = query.trim().slice(0, 100)
    if (!q) return []
    const body = await this.get(`/search?q=${encodeURIComponent(q)}&t=${type}&limit=200`, signal) as { results?: { slug?: unknown }[] }
    return (body.results ?? []).map(r => r.slug).filter((s): s is string => typeof s === 'string')
  }

  private cached(path: string): Promise<unknown> {
    let p = this.cache.get(path)
    if (!p) {
      // Fetched without the caller's signal: one caller giving up must not fail the request for the others.
      p = this.get(path)
      this.cache.set(path, p)
      p.catch(() => this.cache.delete(path))
    }
    return p
  }

  private async get(path: string, signal?: AbortSignal): Promise<unknown> {
    let res: Response
    try {
      res = await this.fetchFn(POLY_HAVEN_API + path, { signal, credentials: 'omit' })
    } catch (e) {
      if ((e as Error)?.name === 'AbortError') throw e
      throw new PolyHavenError('Poly Haven could not be reached. Check the connection and try again.')
    }
    if (!res.ok) throw new PolyHavenError(`Poly Haven answered ${res.status}${res.statusText ? ` ${res.statusText}` : ''}.`, res.status)
    return res.json()
  }
}
