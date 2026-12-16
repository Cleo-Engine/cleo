import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Events, Node, Scene, setGameHost, type CleoEngine } from 'cleo'
import { startEmbedBridge, type EmbedBridge } from '../src/player/embed/bridge'
import { CleoPlayer } from '../src/player/embed/sdk'
import type { PlayerHandle } from '../src/player/boot'

// A page and an embedded application, end to end: cleo-embed.js (src/player/embed/sdk.ts) on one side, the
// application's bridge (src/player/embed/bridge.ts) on the other, joined by two fake windows that deliver postMessage
// the way a browser does (later, with the sender's origin and window).

const PAGE = 'https://dash.example'
const GAME = 'https://game.example'

type Listener = (event: { source: unknown; origin: string; data: unknown }) => void

/** A window that only receives messages. */
function fakeWindow() {
  const listeners = new Set<Listener>()
  return {
    listeners,
    addEventListener: (type: string, fn: Listener) => { if (type === 'message') listeners.add(fn) },
    removeEventListener: (type: string, fn: Listener) => { if (type === 'message') listeners.delete(fn) },
    deliver(source: unknown, origin: string, data: unknown) {
      const copy = structuredClone(data)
      queueMicrotask(() => { for (const fn of [...listeners]) fn({ source, origin, data: copy }) })
    },
  }
}

let pageWindow: ReturnType<typeof fakeWindow>
let gameWindow: ReturnType<typeof fakeWindow> & { parent: unknown }
let frame: { contentWindow: { postMessage(data: unknown, target: string): void }; src: string; remove(): void }
let parentSeenByGame: { postMessage(data: unknown, target: string): void }
let bridge: EmbedBridge | null = null
const posted: { to: string; data: any }[] = []

beforeEach(() => {
  posted.length = 0
  pageWindow = fakeWindow()
  // The page's own globals, as cleo-embed.js reads them.
  ;(globalThis as any).window = {
    addEventListener: pageWindow.addEventListener, removeEventListener: pageWindow.removeEventListener,
    setInterval, clearInterval, setTimeout, clearTimeout,
  }
  ;(globalThis as any).location = { href: `${PAGE}/`, origin: PAGE }
  // What the application calls its parent: posting to it reaches the page, from the frame.
  parentSeenByGame = {
    postMessage(data, target) {
      posted.push({ to: target, data })
      if (target === PAGE || target === '*') pageWindow.deliver(frame.contentWindow, GAME, data)
    },
  }
  gameWindow = Object.assign(fakeWindow(), { parent: parentSeenByGame as unknown })
  // What the page holds: posting into the frame reaches the application, from the page.
  frame = {
    contentWindow: { postMessage(data, target) { if (target === GAME || target === '*') gameWindow.deliver(parentSeenByGame, PAGE, data) } },
    src: `${GAME}/index.html`,
    remove() {},
  }
  setGameHost({ loadScene() {}, currentSceneName: () => 'Plant', sceneNames: () => ['Plant', 'Site'] })
})

afterEach(() => {
  bridge?.stop()
  bridge = null
  setGameHost(null)
  delete (globalThis as any).window
  delete (globalThis as any).location
})

function game(config: unknown): Scene {
  const scene = new Scene()
  scene.addNode(new Node('Building'))
  const handle = { engine: { scene } as unknown as CleoEngine, currentSceneName: () => 'Plant' } as PlayerHandle
  bridge = startEmbedBridge(handle, config, { win: gameWindow as unknown as Window })
  return scene
}

const allowPage = { enabled: true, allowedOrigins: [PAGE] }

describe('embedding a game', () => {
  it('answers hello with who the game is', async () => {
    game(allowPage)
    const player = await CleoPlayer.connect(frame as unknown as HTMLIFrameElement, { timeoutMs: 2000 })
    expect(player.info.scenes).toEqual(['Plant', 'Site'])
    expect(player.info.scene).toBe('Plant')
    expect(player.info.contract).toBeGreaterThanOrEqual(92)
    expect(posted.every(p => p.to === PAGE)).toBe(true)
    player.destroy()
  })

  it('answers requests, and rejects with the game\'s reason', async () => {
    game(allowPage)
    const player = await CleoPlayer.connect(frame as unknown as HTMLIFrameElement, { timeoutMs: 2000 })
    expect(await player.find('Building')).toEqual([expect.objectContaining({ name: 'Building', path: 'Building' })])
    await player.set('Building', 'position', [1, 2, 3])
    expect(await player.get('Building', 'position')).toEqual({ position: [1, 2, 3] })
    await expect(player.get('Nowhere', 'position')).rejects.toThrow(/No node 'Nowhere'/)
    player.destroy()
  })

  it('refuses a page from an origin it does not allow, and says why to that page only', async () => {
    game({ enabled: true, allowedOrigins: ['https://other.example'] })
    await expect(CleoPlayer.connect(frame as unknown as HTMLIFrameElement, { timeoutMs: 2000 })).rejects.toThrow(/does not let https:\/\/dash.example/)
    expect(posted.map(p => p.to)).toEqual([PAGE])
  })

  it('stays silent when embedding is off', async () => {
    game({ enabled: false, allowedOrigins: ['*'] })
    await expect(CleoPlayer.connect(frame as unknown as HTMLIFrameElement, { timeoutMs: 300 })).rejects.toThrow(/did not answer/)
    expect(posted).toEqual([])
  })

  it('trades events with the game\'s scripts on the page channel, never echoing the page\'s own', async () => {
    game(allowPage)
    const player = await CleoPlayer.connect(frame as unknown as HTMLIFrameElement, { timeoutMs: 2000 })
    const heardByScript: unknown[] = []
    const stopScript = Events.on('page:Highlight', (payload: unknown) => { heardByScript.push(payload) })
    const heardByPage: unknown[] = []
    player.on('Highlight', p => heardByPage.push(p))
    player.on('Alarm', p => heardByPage.push(p))

    await player.emit('Highlight', { id: 'P-3' })
    expect(heardByScript).toEqual([{ id: 'P-3' }])

    const pump = new Node('Pump')
    Events.emit('page:Alarm', { level: 2, node: pump })
    await new Promise(r => setTimeout(r, 10))
    expect(heardByPage).toEqual([{ level: 2, node: expect.objectContaining({ name: 'Pump' }) }])
    stopScript()
    player.destroy()
  })

  it('tells the page when a scene starts', async () => {
    game(allowPage)
    const player = await CleoPlayer.connect(frame as unknown as HTMLIFrameElement, { timeoutMs: 2000 })
    const scenes: string[] = []
    player.onSceneChange(name => scenes.push(name))
    bridge!.sceneStarted('Site')
    await new Promise(r => setTimeout(r, 10))
    expect(scenes).toEqual(['Site'])
    player.destroy()
  })

  it('does nothing when the game is not in a frame', () => {
    const lonely = Object.assign(fakeWindow(), {} as { parent?: unknown })
    lonely.parent = lonely
    const handle = { engine: { scene: new Scene() } as unknown as CleoEngine, currentSceneName: () => 'Plant' } as PlayerHandle
    const b = startEmbedBridge(handle, allowPage, { win: lonely as unknown as Window })
    expect(lonely.listeners.size).toBe(0)
    b.stop()
  })
})
