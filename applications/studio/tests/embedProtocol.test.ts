import { describe, expect, it } from 'vitest'
import {
  DEFAULT_EMBED_CONFIG, isGameMessage, isPageMessage, normalizeOrigin, originAllowed, parseEmbedConfig, permissionFor, toWire,
} from '../src/player/embed/protocol'
import { embedOf, parseProjectSettings, projectSettingsConfig } from '../src/features/options/projectSettings'
import { playerFeaturesFor } from '../src/features/publish/playerManifest'

// The embed protocol (src/player/embed/protocol.ts): what a page that embeds a published application and the
// application's bridge say to each other, and the project setting that turns it on.

describe('embed config', () => {
  it('reads nothing as off, with no page allowed and every permission on', () => {
    expect(parseEmbedConfig(undefined)).toEqual(DEFAULT_EMBED_CONFIG)
    expect(parseEmbedConfig({ enabled: 'yes' }).enabled).toBe(false)
  })

  it('keeps origins as the browser reports them and drops what is not one', () => {
    const c = parseEmbedConfig({ enabled: true, allowedOrigins: ['https://dash.example.com/', 'http://localhost:5173/app', '', 4, '*'] })
    expect(c.allowedOrigins).toEqual(['https://dash.example.com', 'http://localhost:5173', '*'])
  })

  it('reads each permission it is given and defaults the rest', () => {
    const c = parseEmbedConfig({ enabled: true, permissions: { write: false, capture: 'no' } })
    expect(c.permissions.write).toBe(false)
    expect(c.permissions.capture).toBe(true)
    expect(c.permissions.scenes).toBe(true)
  })

  it('allows an origin only when listed, or when any is', () => {
    expect(originAllowed('https://a.example', ['https://a.example'])).toBe(true)
    expect(originAllowed('https://b.example', ['https://a.example'])).toBe(false)
    expect(originAllowed('https://b.example', ['*'])).toBe(true)
    expect(originAllowed('https://b.example', [])).toBe(false)
    expect(normalizeOrigin(' https://a.example:8443/x/ ')).toBe('https://a.example:8443')
  })

  it('names the permission each request needs, and none for reads', () => {
    expect(permissionFor('node.find')).toBeNull()
    expect(permissionFor('node.get')).toBeNull()
    expect(permissionFor('pick')).toBeNull()
    expect(permissionFor('node.set')).toBe('write')
    expect(permissionFor('scene.load')).toBe('scenes')
    expect(permissionFor('camera.flyTo')).toBe('camera')
    expect(permissionFor('events.emit')).toBe('events')
    expect(permissionFor('data.auth')).toBe('data')
    expect(permissionFor('capture')).toBe('capture')
  })
})

describe('embed messages', () => {
  it('tells the protocol\'s messages from the page\'s other traffic', () => {
    expect(isPageMessage({ cleo: 1, type: 'hello', protocol: 1 })).toBe(true)
    expect(isPageMessage({ cleo: 1, type: 'request', id: 3, request: { type: 'scene.list' } })).toBe(true)
    expect(isPageMessage({ cleo: 1, type: 'request', id: '3', request: { type: 'scene.list' } })).toBe(false)
    expect(isPageMessage({ type: 'hello', protocol: 1 })).toBe(false)
    expect(isPageMessage('hello')).toBe(false)
    expect(isGameMessage({ cleo: 1, type: 'ready' })).toBe(true)
    expect(isGameMessage({ cleo: 1, type: 'hello', protocol: 1 })).toBe(false)
  })

  it('carries values as plain data', () => {
    expect(toWire(new Float32Array([1, 2, 3]))).toEqual([1, 2, 3])
    expect(toWire(new Map([['a', 1]]))).toEqual({ a: 1 })
    expect(toWire({ a: [1, NaN, undefined], f: () => 1 })).toEqual({ a: [1, null, null], f: null })
    class Thing { x = 1 }
    expect(toWire(new Thing())).toBe('Thing')
    expect(toWire(new Thing(), () => ({ kind: 'thing' }))).toEqual({ kind: 'thing' })
    const deep: any = {}
    let at = deep
    for (let i = 0; i < 20; i++) at = at.next = {}
    expect(() => JSON.stringify(toWire(deep))).not.toThrow()
  })
})

describe('the project setting', () => {
  it('stays absent until set, and reaches the published config only when on', () => {
    const plain = parseProjectSettings({})
    expect(plain.embed).toBeUndefined()
    expect(embedOf(plain).enabled).toBe(false)
    expect(projectSettingsConfig(plain).embed).toBeUndefined()

    const on = parseProjectSettings({ embed: { enabled: true, allowedOrigins: ['https://dash.example.com'], permissions: { capture: false } } })
    expect(projectSettingsConfig(on).embed).toEqual({
      enabled: true, allowedOrigins: ['https://dash.example.com'],
      permissions: { scenes: true, write: true, camera: true, events: true, data: true, capture: false },
    })
    const off = parseProjectSettings({ embed: { enabled: false, allowedOrigins: ['*'] } })
    expect(projectSettingsConfig(off).embed).toBeUndefined()
  })

  it('ships the page bridge only with a game that embeds', () => {
    const build = { features: { embed: { files: ['chunks/embed.js'], bytes: 1, deps: [] } } }
    expect(playerFeaturesFor({ physics: { backend: 'cannon' } }, build)).not.toContain('embed')
    expect(playerFeaturesFor({ physics: { backend: 'cannon' }, embed: { enabled: true } }, build)).toContain('embed')
  })
})
