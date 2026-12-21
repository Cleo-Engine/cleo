import { afterEach, describe, expect, it, vi } from 'vitest'
import { resolveVideoSource, setVideoSourceResolver } from 'cleo'
import { packDataBinForPlay } from '../src/features/publish/pack'
import { collectVideoIds } from '../src/features/publish/buildMultiSceneAppData'
import { MEDIA_WORKER_SOURCE } from '../src/features/publish/mediaWorker'
import { blobSource, bufferSource } from '../src/player/dataBinSource'
import { readDataHeader } from '../src/player/unpack'
import { installVideoSources } from '../src/player/videoSources'

// Videos in a published application (features/publish/pack.ts, player/videoSources.ts): each stored whole in data.bin,
// played from where it lies there, and the media worker a web build reads it through by range.

afterEach(() => setVideoSourceResolver(null))

const file = (bytes: number[], type = 'video/mp4') => new Blob([new Uint8Array(bytes)], { type })

describe('collecting the videos an application plays', () => {
  it('takes what Video and UI Video nodes play and what materials name as a video\'s picture', () => {
    const out = new Set<string>()
    collectVideoIds({
      type: 'node', children: [
        { type: 'video', video: { videoId: 'tv' } },
        { type: 'uiVideo', ui: { videoId: 'menu' } },
        { type: 'model', model: { materials: [{ textures: { emissiveMap: 'video:billboard', baseColorTexture: 'tex-1' } }] } },
        { type: 'video', video: { videoId: null } },
        { type: 'model', geometry: new Float32Array(4) },
      ],
    }, out)
    expect([...out].sort()).toEqual(['billboard', 'menu', 'tv'])
  })
})

describe('a video in data.bin', () => {
  for (const kind of ['blob', 'buffer'] as const) {
    it(`is stored as its file, with its captions, and plays from a ${kind} source`, async () => {
      const bytes = Array.from({ length: 300 }, (_, i) => i % 251)
      const { buffer } = await packDataBinForPlay({
        scenes: {}, videos: [{ id: 'clip', blob: file(bytes), mime: 'video/mp4', captions: 'WEBVTT\n\n00:01.000 --> 00:02.000\nHello' }],
      })
      const source = kind === 'blob' ? blobSource(new Blob([buffer])) : bufferSource(buffer)
      const header = await readDataHeader(source)
      const video = header.manifest.videos![0]
      expect(video).toMatchObject({ id: 'clip', mime: 'video/mp4', l: 300 })
      // Stored, never compressed: the bytes in data.bin ARE the file a <video> plays.
      const stored = await source.read(header.blobStart + video.o, video.l)
      expect([...stored]).toEqual(bytes)

      const created: Blob[] = []
      const createObjectURL = vi.spyOn(URL, 'createObjectURL').mockImplementation((b: Blob | MediaSource) => { created.push(b as Blob); return `blob:test-${created.length}` })
      try {
        installVideoSources({ source, header, claimed: new Set() }, header.manifest)
        const resolved = await resolveVideoSource('clip')
        expect(resolved?.url).toBe('blob:test-1')
        expect(resolved?.captions).toEqual([{ start: 1, end: 2, text: 'Hello' }])
        expect(created[0].type).toBe('video/mp4')
        expect([...new Uint8Array(await created[0].arrayBuffer())]).toEqual(bytes)
        expect(await resolveVideoSource('nope')).toBeNull()
      } finally {
        createObjectURL.mockRestore()
      }
    })
  }

  it('leaves out a video with no file', async () => {
    const { buffer } = await packDataBinForPlay({ scenes: {}, videos: [{ id: 'empty', blob: new Blob([]), mime: 'video/mp4' }] })
    const header = await readDataHeader(bufferSource(buffer))
    expect(header.manifest.videos).toBeUndefined()
  })
})

describe('the media worker', () => {
  /** The worker's source run against a stand-in for its global scope, and files served by `files`. */
  function worker(files: Record<string, Uint8Array>) {
    const handlers: Record<string, (e: any) => void> = {}
    const asked: string[] = []
    const scope = {
      location: { origin: 'https://game.test' },
      registration: { scope: 'https://game.test/app/' },
      clients: { claim: async () => {} },
      skipWaiting: () => {},
      addEventListener: (type: string, fn: (e: any) => void) => { handlers[type] = fn },
    }
    const fetch = async (url: string | URL, init: RequestInit) => {
      const href = String(url)
      const range = String((init.headers as Record<string, string>).Range)
      asked.push(`${href} ${range}`)
      const bin = files[href]
      const m = /bytes=(\d+)-(\d+)/.exec(range)!
      const start = Number(m[1]), end = Number(m[2])
      return new Response(bin.slice(start, end + 1), { status: 206, headers: { 'Content-Range': `bytes ${start}-${end}/${bin.length}` } })
    }
    new Function('self', 'fetch', MEDIA_WORKER_SOURCE)(scope, fetch)
    const request = async (path: string, range?: string): Promise<Response | undefined> => {
      let answer: Promise<Response> | undefined
      handlers.fetch({
        request: new Request(`https://game.test/app/${path}`, range ? { headers: { Range: range } } : {}),
        respondWith: (r: Promise<Response>) => { answer = r },
      })
      return answer ? await answer : undefined
    }
    return { request, asked }
  }

  const bin = new Uint8Array(Array.from({ length: 64 }, (_, i) => i))
  const at = (url: string, o: number, l: number) => `${encodeURIComponent(url)}@${o}-${l}`
  const path = `cleo-media/20/clip.mp4?parts=${at('https://game.test/app/data.bin', 10, 20)}&type=video%2Fmp4`

  it('answers a range of a part of data.bin as a file of its own', async () => {
    const { request, asked } = worker({ 'https://game.test/app/data.bin': bin })
    const res = (await request(path, 'bytes=2-5'))!
    expect(res.status).toBe(206)
    expect(res.headers.get('content-range')).toBe('bytes 2-5/20')
    expect(res.headers.get('content-type')).toBe('video/mp4')
    expect([...new Uint8Array(await res.arrayBuffer())]).toEqual([12, 13, 14, 15])
    expect(asked).toEqual(['https://game.test/app/data.bin bytes=12-15'])
  })

  it('answers an open range to the part\'s end, the whole part without one, and refuses one past it', async () => {
    const { request } = worker({ 'https://game.test/app/data.bin': bin })
    const open = (await request(path, 'bytes=15-'))!
    expect(open.headers.get('content-range')).toBe('bytes 15-19/20')
    expect([...new Uint8Array(await open.arrayBuffer())]).toEqual([25, 26, 27, 28, 29])
    const whole = (await request(path))!
    expect(whole.status).toBe(200)
    expect(whole.headers.get('content-length')).toBe('20')
    expect((await request(path, 'bytes=20-'))!.status).toBe(416)
  })

  it('joins a video cut across two pack files, a range over the cut included', async () => {
    const a = new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7]), b = new Uint8Array([8, 9, 10, 11])
    const { request, asked } = worker({ 'https://game.test/app/packs/a.bin': a, 'https://game.test/app/packs/b.bin': b })
    const split = `cleo-media/10/clip.mp4?parts=${at('https://game.test/app/packs/a.bin', 2, 6)},${at('https://game.test/app/packs/b.bin', 0, 4)}&type=video%2Fmp4`
    const res = (await request(split, 'bytes=4-7'))!
    expect(res.status).toBe(206)
    expect(res.headers.get('content-range')).toBe('bytes 4-7/10')
    expect([...new Uint8Array(await res.arrayBuffer())]).toEqual([6, 7, 8, 9])
    expect(asked).toEqual(['https://game.test/app/packs/a.bin bytes=6-7', 'https://game.test/app/packs/b.bin bytes=0-1'])
    const whole = (await request(split))!
    expect([...new Uint8Array(await whole.arrayBuffer())]).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11])
  })

  it('leaves every other request to the page, and reads no file of another origin', async () => {
    const { request } = worker({ 'https://game.test/app/data.bin': bin })
    expect(await request('data.bin')).toBeUndefined()
    expect(await request('index.html')).toBeUndefined()
    const elsewhere = (await request(`cleo-media/4/x.mp4?parts=${at('https://evil.test/data.bin', 0, 4)}`))!
    expect(elsewhere.status).toBe(403)
  })
})
