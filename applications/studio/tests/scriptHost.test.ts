import { describe, expect, it } from 'vitest'
import { hostForScriptOpen, shownSceneKey, shownTabOf } from '../src/features/scriptHost'
import { SCENE_TAB_ID, type EditorTab } from '../src/features/engineContextTypes'

// Which document a script tab stands over: the scene or the template it was opened from.

const scene: EditorTab = { id: SCENE_TAB_ID, kind: 'scene', title: 'Level' }
const door: EditorTab = { id: 'tab-door', kind: 'template', title: 'Door', templateId: 'door' }
const sequence: EditorTab = { id: 'tab-seq', kind: 'sequence', title: 'Intro', sequenceId: 'intro' }
const material: EditorTab = { id: 'tab-mat', kind: 'material', title: 'Rock', materialId: 'rock' }
const script = (host: string | null): EditorTab => ({ id: 'tab-script', kind: 'script', title: 'Hinge', scriptId: 'hinge', scriptHostTabId: host })

describe('a script tab', () => {
  it('stands over the template it was opened from, else the scene', () => {
    expect(hostForScriptOpen(door)).toBe('tab-door')
    expect(hostForScriptOpen(scene)).toBe(SCENE_TAB_ID)
    expect(hostForScriptOpen(sequence)).toBe(SCENE_TAB_ID)
    expect(hostForScriptOpen(material)).toBe(SCENE_TAB_ID)
    expect(hostForScriptOpen(undefined)).toBe(SCENE_TAB_ID)
    // Opened from another script's tab (Go to Definition): that tab's host.
    expect(hostForScriptOpen(script('tab-door'))).toBe('tab-door')
    expect(hostForScriptOpen(script(null))).toBe(SCENE_TAB_ID)
  })

  it('shows its template while that tab is open with its scene built, else the scene', () => {
    const tabs = [scene, door, script('tab-door')]
    const built = () => true
    expect(shownTabOf(tabs[2], tabs, built)).toBe(door)
    expect(shownSceneKey(tabs[2], tabs, built)).toBe('tab-door')
    // The template tab and its script tab show one scene: going between them keeps the selection.
    expect(shownSceneKey(door, tabs, built)).toBe(shownSceneKey(tabs[2], tabs, built))
    // Closed, or not built yet: the scene.
    expect(shownTabOf(script('tab-door'), [scene], built).kind).toBe('script')
    expect(shownSceneKey(script('tab-door'), [scene], built)).toBe(SCENE_TAB_ID)
    expect(shownSceneKey(script('tab-door'), tabs, () => false)).toBe(SCENE_TAB_ID)
    // A host that is no template (a stale id now naming another kind of tab): the scene.
    expect(shownSceneKey(script('tab-mat'), [scene, material], built)).toBe(SCENE_TAB_ID)
  })

  it('over the scene shares its key with the scene and Sequencer tabs, not with a template', () => {
    const tabs = [scene, door, sequence]
    const built = () => true
    expect(shownSceneKey(script(SCENE_TAB_ID), tabs, built)).toBe(SCENE_TAB_ID)
    expect(shownSceneKey(scene, tabs, built)).toBe(SCENE_TAB_ID)
    expect(shownSceneKey(sequence, tabs, built)).toBe(SCENE_TAB_ID)
    expect(shownSceneKey(door, tabs, built)).toBe('tab-door')
    expect(shownSceneKey(material, tabs, built)).toBe('tab-mat')
  })
})
