// The Cleo Companion (applications/companion): the small app on the user's computer that runs the agent host for
// an editor with no dev server behind it -- the web editor, and the installed desktop app. This module is what the
// editor knows about it: where its host listens, how this build finds a host at all, and where the companion's
// installers are (the rolling `companion` release, read on the web through the examples Worker, which adds the
// CORS header GitHub's downloads lack; tools/ci/examples-worker).

/**
 * The companion host's port (applications/mcp/src/discovery.mjs COMPANION_PORT; keep them equal). A web editor
 * cannot read a discovery file, so it looks here. VITE_CLEO_AGENT_PORT moves it for an isolated test build only.
 */
export const COMPANION_PORT = Number(import.meta.env.VITE_CLEO_AGENT_PORT) || 47616

/** The link that starts the installed companion (it registers the scheme). */
export const COMPANION_START_URL = 'cleo-companion://start'

/**
 * How this build reaches an agent host:
 * - `dev`: its dev server serves the discovery file and starts the checkout's host (desktop:dev included);
 * - `desktop`: the installed desktop app, whose main process reads the companion's discovery file;
 * - `web`: a hosted page: the companion's fixed port, no token, allowed by the user in the companion;
 * - `unsupported`: a browser that blocks a secure page from reaching the computer it runs on (Safari).
 */
export type BridgeMode = 'dev' | 'desktop' | 'web' | 'unsupported'

export function bridgeModeFor(env: { dev: boolean; desktopAgent: boolean; userAgent: string }): BridgeMode {
  if (env.dev) return 'dev'
  if (env.desktopAgent) return 'desktop'
  if (isSafari(env.userAgent)) return 'unsupported'
  return 'web'
}

export function bridgeMode(): BridgeMode {
  const desktop = (globalThis as any).cleoDesktop
  return bridgeModeFor({
    dev: !!import.meta.env.DEV,
    desktopAgent: typeof desktop === 'object' && !!desktop?.agent,
    userAgent: typeof navigator === 'undefined' ? '' : navigator.userAgent,
  })
}

/** Safari (desktop or iOS), which treats a secure page's ws://127.0.0.1 as mixed content. Not Chrome or Edge on a Mac. */
export function isSafari(userAgent: string): boolean {
  return /Safari\//.test(userAgent) && !/(Chrome|Chromium|CriOS|Edg|OPR|Firefox|FxiOS)\//.test(userAgent)
}

/** The companion's platforms (it is built for Windows and Linux). */
export type CompanionOs = 'windows' | 'linux' | 'mac' | 'other'

export function detectOs(userAgent: string, platform = ''): CompanionOs {
  const s = `${platform} ${userAgent}`
  if (/Android|iPhone|iPad|CrOS/i.test(s)) return 'other'
  if (/Win/i.test(s)) return 'windows'
  if (/Mac/i.test(s)) return 'mac'
  if (/Linux|X11/i.test(s)) return 'linux'
  return 'other'
}

/** One installer on the release (tools/companion/release.mjs writes the index). */
export interface CompanionFile {
  os: 'windows' | 'linux'
  arch: string
  /** The asset's name on the release. */
  name: string
  bytes: number
  sha256: string
}

/** The release's `index.json`. */
export interface CompanionIndex {
  version: 1
  companion: { version: string; files: CompanionFile[] }
}

/**
 * Where the companion's files are, ending in `/`: the examples Worker's `companion/` (the editor build is made with
 * its URL, VITE_CLEO_EXAMPLES_URL), or null when this build has none (a dev build without the variable).
 */
export function resolveCompanionBase(workerUrl: string | undefined): string | null {
  if (!workerUrl) return null
  return `${workerUrl.endsWith('/') ? workerUrl : `${workerUrl}/`}companion/`
}

export function companionBase(): string | null {
  return resolveCompanionBase(import.meta.env.VITE_CLEO_EXAMPLES_URL)
}

/** The index, or null when there is none to read (no Worker, no release yet, offline). */
export async function loadCompanionIndex(base = companionBase()): Promise<CompanionIndex | null> {
  if (!base) return null
  try {
    const res = await fetch(`${base}index.json`, { cache: 'no-cache' })
    if (!res.ok || !(res.headers.get('content-type') ?? '').includes('json')) return null
    const index = await res.json()
    return index?.version === 1 && Array.isArray(index?.companion?.files) ? index as CompanionIndex : null
  } catch { return null }
}

/**
 * The download for `os`: its file in the index, and the Worker's stable link for that platform, which redirects
 * to the current installer on the release. Null for a platform the companion is not built for.
 */
export function companionDownload(base: string | null, index: CompanionIndex | null, os: CompanionOs): { url: string; file: CompanionFile } | null {
  if (!base || !index || (os !== 'windows' && os !== 'linux')) return null
  const file = index.companion.files.find(f => f.os === os)
  return file ? { url: `${base}download/${os}`, file } : null
}

/**
 * Whether this page may reach the computer it runs on: Chrome's Local Network Access permission for loopback,
 * `loopback-network`. 'unknown' where the browser has no such permission (it then asks nothing) or cannot say.
 * Never the older name `local-network-access`: Chrome's guidance is that querying it crashes older renderers.
 */
export async function loopbackPermission(): Promise<'granted' | 'denied' | 'prompt' | 'unknown'> {
  const permissions = typeof navigator === 'undefined' ? undefined : navigator.permissions
  if (!permissions?.query) return 'unknown'
  try {
    return (await permissions.query({ name: 'loopback-network' as PermissionName })).state
  } catch {
    return 'unknown'
  }
}

/** "12.3 MB" */
export function formatSize(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`
}
