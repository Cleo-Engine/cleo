// Web Studio's way to two rolling releases: `examples` (the gallery's projects) and `companion` (the Cleo
// Companion's installers). A page can only read a response another site allows it to (an
// Access-Control-Allow-Origin header), and GitHub's release downloads -- github.com, then the
// release-assets.githubusercontent.com it redirects to -- send none, so Studio cannot fetch() them. This Worker
// fetches the file on the page's behalf and passes it through with the header added. Nothing is stored: the
// releases (tools/examples/release.mjs, tools/companion/release.mjs) stay the only copies.
//
//   GET /index.json                    the gallery's catalogue (never cached for long: it changes in place)
//   GET /<slug>-<sha8>.zip             an example (named by its content, so cached for good)
//   GET /<slug>-<sha8>.png             its thumbnail
//   GET /prefabs/index.json            the Prefabs tab's catalogue (the `prefabs` release: tools/prefabs/release.mjs)
//   GET /prefabs/<slug>-<v>-<sha8>.cleoprefab   a prefab (named by its content, so cached for good)
//   GET /prefabs/<slug>-<sha8>.png     its picture
//   GET /companion/index.json          the companion's installers (features/agentBridge/companion.ts)
//   GET /companion/download/<os>       a redirect to this platform's current installer, `windows` or `linux`: a
//                                      download is a navigation, which needs no CORS, so ~100 MB never streams
//                                      through here
//
// Only names of those shapes, and only GET/HEAD/OPTIONS: it serves two releases of one repository, not as an open
// proxy. REPO, TAG, PREFABS_TAG and COMPANION_TAG come from wrangler.toml. Desktop Studio does not come through here for the
// examples: its main process fetches the release directly (app-kit/desktop/main.js).

const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/

const TYPES = { '.json': 'application/json', '.zip': 'application/zip', '.png': 'image/png' }
/** What the prefabs release holds. */
const PREFAB_TYPES = { '.json': 'application/json', '.cleoprefab': 'application/zip', '.png': 'image/png' }

/** The companion's platforms, by the `os` its index names. */
const COMPANION_OS = new Set(['windows', 'linux'])

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Expose-Headers': 'Content-Length, ETag',
  // Under Studio's Cross-Origin-Embedder-Policy an <img> of a thumbnail loads either way (credentialless);
  // this keeps it loading under require-corp too.
  'Cross-Origin-Resource-Policy': 'cross-origin',
}

const ext = (name) => { const i = name.lastIndexOf('.'); return i < 0 ? '' : name.slice(i).toLowerCase() }

function reply(status, body, extra = {}) {
  return new Response(body, { status, headers: { ...CORS, 'Content-Type': 'text/plain; charset=utf-8', ...extra } })
}

const release = (env, tag, name) => `https://github.com/${env.REPO}/releases/download/${tag}/${name}`

/** A file of a release, passed through with CORS. `cache`: how long a browser may keep it. */
async function passThrough(request, url, type, cache) {
  const upstream = await fetch(url, { method: request.method, redirect: 'follow' })
  if (upstream.status === 404) return reply(404, 'Not found', { 'Cache-Control': 'no-cache' })
  if (!upstream.ok) return reply(502, `The release answered HTTP ${upstream.status}`, { 'Cache-Control': 'no-cache' })
  const headers = new Headers(CORS)
  headers.set('Content-Type', type)
  for (const h of ['Content-Length', 'ETag', 'Last-Modified']) {
    const v = upstream.headers.get(h)
    if (v) headers.set(h, v)
  }
  headers.set('Cache-Control', cache)
  // Streamed through, never buffered: a Worker's memory is far smaller than an example.
  return new Response(request.method === 'HEAD' ? null : upstream.body, { status: 200, headers })
}

/** /companion/...: the index, or a redirect to an installer it names. */
async function companion(request, env, rest) {
  const tag = env.COMPANION_TAG || 'companion'
  if (rest === 'index.json') return passThrough(request, release(env, tag, 'index.json'), TYPES['.json'], 'no-cache')
  const os = /^download\/([a-z]+)$/.exec(rest)?.[1]
  if (!os || !COMPANION_OS.has(os)) return reply(404, 'Not found')
  const res = await fetch(release(env, tag, 'index.json'), { redirect: 'follow', cf: { cacheTtl: 60 } })
  if (res.status === 404) return reply(404, 'The Cleo Companion has not been released yet', { 'Cache-Control': 'no-cache' })
  if (!res.ok) return reply(502, `The release answered HTTP ${res.status}`, { 'Cache-Control': 'no-cache' })
  let index
  try { index = await res.json() } catch { return reply(502, 'The release index is not JSON', { 'Cache-Control': 'no-cache' }) }
  const file = (index?.companion?.files ?? []).find((f) => f?.os === os)
  if (!file || typeof file.name !== 'string' || !NAME.test(file.name) || file.name.includes('..')) {
    return reply(404, `No Cleo Companion for ${os} yet`, { 'Cache-Control': 'no-cache' })
  }
  return new Response(null, { status: 302, headers: { ...CORS, Location: release(env, tag, file.name), 'Cache-Control': 'no-cache' } })
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...CORS, 'Access-Control-Max-Age': '86400' } })
    if (request.method !== 'GET' && request.method !== 'HEAD') return reply(405, 'Method not allowed', { Allow: 'GET, HEAD, OPTIONS' })

    let name
    try { name = decodeURIComponent(new URL(request.url).pathname.slice(1)) } catch { return reply(404, 'Not found') }
    if (name.startsWith('companion/')) return companion(request, env, name.slice('companion/'.length))
    if (name.startsWith('prefabs/')) {
      const file = name.slice('prefabs/'.length)
      if (!NAME.test(file) || file.includes('..') || !PREFAB_TYPES[ext(file)]) return reply(404, 'Not found')
      return passThrough(request, release(env, env.PREFABS_TAG || 'prefabs', file), PREFAB_TYPES[ext(file)],
        file === 'index.json' ? 'no-cache' : 'public, max-age=31536000, immutable')
    }
    if (!NAME.test(name) || name.includes('..') || !TYPES[ext(name)]) return reply(404, 'Not found')

    // index.json is replaced in place by every publish; everything else is named by its content.
    return passThrough(request, release(env, env.TAG, name), TYPES[ext(name)], name === 'index.json' ? 'no-cache' : 'public, max-age=31536000, immutable')
  },
}
