import { describe, expect, it } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import {
  COMPANION_PORT, bridgeModeFor, companionDownload, detectOs, formatSize, isSafari, resolveCompanionBase,
  type CompanionIndex,
} from '../src/features/agentBridge/companion'
import { closeOutcome } from '../src/features/agentBridge/bridgeClient'
import { buildEnginePack, docRel, stampOf } from '../src/features/agentBridge/engineFiles'

// The editor's side of the Cleo Companion (applications/companion): how each build finds an agent host, where
// the installers are, what the companion's close codes leave the link in, and the engine files it mirrors.

const CHROME_WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36'
const EDGE_MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36 Edg/141.0.0.0'
const SAFARI_MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Safari/605.1.15'
const FIREFOX_LINUX = 'Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0'

describe('how a build reaches an agent host', () => {
  it('dev builds use their dev server, the installed desktop app its main process, a page the companion', () => {
    expect(bridgeModeFor({ dev: true, desktopAgent: true, userAgent: SAFARI_MAC })).toBe('dev')
    expect(bridgeModeFor({ dev: false, desktopAgent: true, userAgent: CHROME_WIN })).toBe('desktop')
    expect(bridgeModeFor({ dev: false, desktopAgent: false, userAgent: CHROME_WIN })).toBe('web')
    expect(bridgeModeFor({ dev: false, desktopAgent: false, userAgent: FIREFOX_LINUX })).toBe('web')
  })

  it('Safari cannot reach the computer from a secure page; Chrome and Edge on a Mac can', () => {
    expect(isSafari(SAFARI_MAC)).toBe(true)
    expect(isSafari(EDGE_MAC)).toBe(false)
    expect(isSafari(CHROME_WIN)).toBe(false)
    expect(bridgeModeFor({ dev: false, desktopAgent: false, userAgent: SAFARI_MAC })).toBe('unsupported')
  })

  it('the companion port is the one its host listens on', () => {
    const discovery = readFileSync(join(__dirname, '..', '..', 'mcp', 'src', 'discovery.mjs'), 'utf8')
    const port = Number(/export const COMPANION_PORT = (\d+);/.exec(discovery)?.[1])
    expect(COMPANION_PORT).toBe(port)
    const desktop = readFileSync(join(__dirname, '..', '..', 'app-kit', 'desktop', 'agentCompanion.js'), 'utf8')
    expect(Number(/const COMPANION_PORT = (\d+);/.exec(desktop)?.[1])).toBe(port)
  })
})

describe("the companion's close codes", () => {
  it('a refusal, a no and an unanswered question wait for the user; anything else looks again', () => {
    expect(closeOutcome(4401, true)).toEqual({ state: 'rejected', park: true })
    expect(closeOutcome(4403, true)).toEqual({ state: 'denied', park: true })
    expect(closeOutcome(4406, true)).toEqual({ state: 'unapproved', park: true })
    expect(closeOutcome(4409, true)).toEqual({ state: 'standby', park: true })
    expect(closeOutcome(1006, true)).toEqual({ state: 'searching', park: false })
    expect(closeOutcome(1006, false)).toEqual({ state: 'off', park: false })
  })
})

describe("the companion's downloads", () => {
  const index: CompanionIndex = {
    version: 1,
    companion: {
      version: '1.2.5',
      files: [
        { os: 'windows', arch: 'x64', name: 'Cleo-Companion-Setup-1.2.5.exe', bytes: 90 * 1024 * 1024, sha256: 'a' },
        { os: 'linux', arch: 'x64', name: 'Cleo-Companion-1.2.5-x86_64.AppImage', bytes: 110 * 1024 * 1024, sha256: 'b' },
      ],
    },
  }

  it('come through the examples Worker, under companion/', () => {
    expect(resolveCompanionBase('https://w.example.workers.dev')).toBe('https://w.example.workers.dev/companion/')
    expect(resolveCompanionBase('https://w.example.workers.dev/')).toBe('https://w.example.workers.dev/companion/')
    expect(resolveCompanionBase(undefined)).toBeNull()
  })

  it('link the Worker\'s stable address for this platform, which redirects to the current installer', () => {
    const base = 'https://w.example/companion/'
    expect(companionDownload(base, index, 'windows')).toEqual({ url: `${base}download/windows`, file: index.companion.files[0] })
    expect(companionDownload(base, index, 'linux')?.url).toBe(`${base}download/linux`)
    expect(companionDownload(base, index, 'mac')).toBeNull()
    expect(companionDownload(null, index, 'windows')).toBeNull()
    expect(companionDownload(base, null, 'windows')).toBeNull()
  })

  it('tell the platform from the browser', () => {
    expect(detectOs(CHROME_WIN, 'Win32')).toBe('windows')
    expect(detectOs(FIREFOX_LINUX, 'Linux x86_64')).toBe('linux')
    expect(detectOs(SAFARI_MAC, 'MacIntel')).toBe('mac')
    expect(detectOs('Mozilla/5.0 (Linux; Android 14)', 'Linux armv8l')).toBe('other')
    expect(formatSize(90 * 1024 * 1024)).toBe('90.0 MB')
  })
})

describe('the engine files the companion mirrors', () => {
  it('are the engine declarations under dist/ and the docs under docs/, and their stamp follows their content', () => {
    const types = [
      { rel: 'node_modules/cleo/package.json', content: '{}' },
      { rel: 'node_modules/cleo/node.d.ts', content: 'export declare class Node {}' },
      { rel: 'node_modules/cleo/cleo.d.ts', content: "export * from './node';" },
      { rel: 'node_modules/@types/x/index.d.ts', content: 'x' },
    ]
    const docs = { '../../../../../docs/scripting/node-api.md': '# Node API', '../../../../../docs/README.md': '# Docs' }
    const pack = buildEnginePack(types, docs)
    expect(pack.declarations.map(f => f.rel)).toEqual(['cleo.d.ts', 'node.d.ts'])
    expect(pack.docs.map(f => f.rel)).toEqual(['README.md', 'scripting/node-api.md'])
    expect(buildEnginePack(types, docs).stamp).toBe(pack.stamp)
    const changed = buildEnginePack(types, { ...docs, '../../../../../docs/README.md': '# Docs!' })
    expect(changed.stamp).not.toBe(pack.stamp)
    expect(docRel('../../docs/a/b.md')).toBe('a/b.md')
    expect(docRel('../../src/a.md')).toBeNull()
    expect(stampOf([])).toMatch(/^[0-9a-f]+$/)
  })
})
