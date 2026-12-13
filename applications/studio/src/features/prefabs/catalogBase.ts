// Where Cleo's own catalogues are read from: the same place the example gallery is (utils/examples.ts), one folder each.
//   - dev and desktop: `<name>/`, relative to the document. Dev serves applications/studio/public/<name>/ (built by the
//     repo's tools); the desktop shell proxies it to the rolling GitHub release of that name (app-kit/desktop/main.js).
//   - the web: the examples Worker (VITE_CLEO_EXAMPLES_URL) + `<name>/`, since GitHub's release downloads send no CORS
//     headers. Without a Worker it is `<name>/` too, which on a deployed site finds nothing: the catalogue is empty.

export interface CatalogHost {
  readonly dev: boolean
  readonly desktop: boolean
  /** The Worker the web build was made with, if any. */
  readonly url?: string
}

/** The base URL of the catalogue `name` ('prefabs'), ending in `/`. */
export function resolveCatalogBase(name: string, host: CatalogHost): string {
  if (host.dev || host.desktop || !host.url) return `${name}/`
  return `${host.url.endsWith('/') ? host.url : `${host.url}/`}${name}/`
}

/**
 * Whether Cleo's catalogues are this checkout's own: a dev server serves them from public/ (the local example gallery,
 * the local prefab catalogue), packed while Studio runs, so what lists them reads them afresh rather than once.
 */
export function localCatalogues(): boolean {
  return !!import.meta.env.DEV
}

/** The base URL of Cleo's own catalogue `name`, for this build. */
export function firstPartyCatalogBase(name: string): string {
  return resolveCatalogBase(name, {
    dev: !!import.meta.env.DEV,
    desktop: typeof (globalThis as { cleoDesktop?: unknown }).cleoDesktop === 'object',
    url: import.meta.env.VITE_CLEO_EXAMPLES_URL,
  })
}

/**
 * A file of a catalogue, or null when there is none. A static host that answers every path with its own page (an SPA
 * fallback: HTTP 200 and text/html) is read as "not there", never as the file.
 */
export async function fetchCatalogFile(
  url: string, init?: RequestInit, fetchFn: (url: string, init?: RequestInit) => Promise<Response> = (u, i) => fetch(u, i),
): Promise<Response | null> {
  const res = await fetchFn(url, init)
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`)
  if ((res.headers.get('content-type') ?? '').includes('text/html')) return null
  return res
}
