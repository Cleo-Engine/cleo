import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import {
  checkPublishSettings, publishAllowed, scenesLoadedBy, FALLBACK_GAME_VERSION,
  type PublishCheckInput, type PublishTarget,
} from '../src/features/publish/publishChecks'
import { parseProjectSettings, type ProjectSettings } from '../src/features/options/projectSettings'

// The publish window's checks (publish/PublishSettingsModal.tsx): what it says before a publish, and when it stops one.

const SCENES = [{ id: 'menu', name: 'Menu' }, { id: 'crypt', name: 'Crypt' }, { id: 'end', name: 'End' }]

function settings(patch: (s: ProjectSettings) => ProjectSettings = s => s): ProjectSettings {
  const s = parseProjectSettings({})
  return patch({ ...s, publish: { ...s.publish, title: 'Dusk' }, identity: { ...s.identity, appId: 'com.studio.dusk' } })
}

function input(over: Partial<PublishCheckInput> = {}): PublishCheckInput {
  return {
    target: 'web', scenes: SCENES, hasOpenScene: true, mainSceneId: 'menu', settings: settings(), projectName: 'Dusk',
    scripts: [], templates: [{ id: 't1', name: 'Player' }], editorBackend: 'webgpu', icon: { state: 'none' }, ...over,
  }
}

const messages = (i: PublishCheckInput, severity?: string) =>
  checkPublishSettings(i).filter(c => !severity || c.severity === severity).map(c => c.message)

describe('publish checks', () => {
  it('say nothing about a project set up for the web', () => {
    expect(checkPublishSettings(input())).toEqual([])
  })

  it('stop a publish with no scene open', () => {
    for (const i of [input({ hasOpenScene: false }), input({ scenes: [] })]) {
      expect(messages(i, 'error')).toHaveLength(1)
      expect(publishAllowed(checkPublishSettings(i))).toBe(false)
    }
    expect(publishAllowed(checkPublishSettings(input()))).toBe(true)
  })

  it('name the scene the application starts in when no start scene is set', () => {
    expect(messages(input({ mainSceneId: '' }), 'warning')).toEqual(['No start scene is set: the application starts in "Menu".'])
  })

  it('find a script that loads a scene left out, by name or id', () => {
    const left = settings(s => ({ ...s, publish: { ...s.publish, excludedScenes: ['crypt', 'menu'] } }))
    const scripts = [
      { name: 'Door', source: "onPress() { App.loadScene('Crypt') }" },
      { name: 'Exit', source: 'App.loadScene("end"); App.loadScene(`menu`)' },
    ]
    // The start scene always ships, so loading it is fine even while it is listed as left out.
    expect(messages(input({ settings: left, scripts }), 'warning'))
      .toEqual(['The script "Door" loads "Crypt", which is left out of the published application.'])
  })

  it('read the scenes a script loads by a literal only', () => {
    expect(scenesLoadedBy("App.loadScene('A'); App.loadScene( \"B\" ); App.loadScene(`C`); App.loadScene(name); App.loadScene(`L${n}`)"))
      .toEqual(['A', 'B', 'C'])
  })

  it('count the autoloads whose template is gone', () => {
    const s = settings(x => ({ ...x, autoloads: ['t1', 'gone', 'gone2'] }))
    expect(messages(input({ settings: s }), 'warning')).toEqual(["2 autoloads' templates are gone: the application skips them."])
  })

  it('warn a web application on WebGPU with no WebGL 2 fallback, whichever way WebGPU was chosen', () => {
    const off = settings(s => ({ ...s, publish: { ...s.publish, webgl2Fallback: false } }))
    expect(messages(input({ settings: off }), 'warning')).toHaveLength(1)
    expect(messages(input({ settings: off, editorBackend: 'webgl2' }), 'warning')).toHaveLength(0)
    const webgpu = settings(s => ({ ...s, publish: { ...s.publish, webgl2Fallback: false, graphicsBackend: 'webgpu' } }))
    expect(messages(input({ settings: webgpu, editorBackend: 'webgl2' }), 'warning')).toHaveLength(1)
    expect(messages(input({ settings: off, target: 'desktop' }), 'warning')).toHaveLength(0)
  })

  it('tell a desktop build what it fills in: its version, its app id, its icon', () => {
    const bare = settings(s => ({ ...s, identity: { ...s.identity, version: 'soon', appId: '' } }))
    for (const target of ['desktop', 'installer'] as PublishTarget[]) {
      expect(messages(input({ target, settings: bare }), 'warning')).toEqual([`"soon" is not a version: the application ships as ${FALLBACK_GAME_VERSION}.`])
      const notes = messages(input({ target, settings: bare }), 'info')
      expect(notes).toContain('No icon is set: the application uses the default icon.')
      expect(notes.some(n => n.startsWith('No app id is set: this publish fixes it as com.cleo.game.dusk'))).toBe(true)
    }
    // The web build has no installer: neither the version nor the app id is its concern.
    expect(checkPublishSettings(input({ settings: bare }))).toEqual([])
  })

  it('pass on what the icon image is like, wherever the application goes', () => {
    expect(messages(input({ icon: { state: 'missing' } }), 'warning')).toHaveLength(1)
    expect(messages(input({ icon: { state: 'ready', width: 128, height: 64 } }), 'warning')).toHaveLength(2)
    expect(messages(input({ icon: { state: 'ready', width: 512, height: 512 } }))).toEqual([])
    expect(messages(input({ icon: { state: 'loading' } }))).toEqual([])
  })

  it('check online play only when it is on', () => {
    const net = (enabled: boolean) => settings(s => ({ ...s, netsync: { ...s.netsync, enabled, playerTemplate: 'Knight', allocator: '' } }))
    expect(checkPublishSettings(input({ settings: net(false) }))).toEqual([])
    expect(messages(input({ settings: net(true) }), 'warning')).toHaveLength(1)
    expect(messages(input({ settings: net(true) }), 'info')).toHaveLength(1)
  })

  it('note an empty title with the name the application gets, errors first', () => {
    const untitled = settings(s => ({ ...s, publish: { ...s.publish, title: '' } }))
    expect(messages(input({ settings: untitled, projectName: 'Ruins' }), 'info')).toEqual(['No title is set: the application is called "Ruins".'])
    const order = checkPublishSettings(input({ settings: untitled, hasOpenScene: false, mainSceneId: '' })).map(c => c.severity)
    expect(order).toEqual(['error', 'warning', 'info'])
  })
})

describe('the publish menu', () => {
  const menu = readFileSync(join(__dirname, '..', 'src', 'features', 'MenuBar.tsx'), 'utf8').replace(/\r\n/g, '\n')

  it('opens the publish window for every target before building', () => {
    expect(menu).toContain("const onPublishWeb = () => setPublishAsk('web');")
    expect(menu).toContain("const onPublishDesktop = (installer: boolean) => setPublishAsk(installer ? 'installer' : 'desktop');")
    expect(menu).toMatch(/\{publishAsk && <PublishSettingsModal target=\{publishAsk\}\s+onAnswer=\{ok => \{ const target = publishAsk; setPublishAsk\(null\); if \(ok\) setPublishGo\(target\); \}\} \/>\}/)
  })

  it('builds from the render after the window closes, so it reads the settings the window left', () => {
    expect(menu).toMatch(/useEffect\(\(\) => \{\s+if \(!publishGo\) return;\s+setPublishGo\(null\);\s+void publishTo\(publishGo\);\s+\}, \[publishGo\]\);/)
  })
})
