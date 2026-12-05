import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { LandscapeNode, Node, Scene, Tilemap, TilemapNode } from 'cleo'
import { ORIENT_ACTIONS, TILEMAP_TOOLS, orientForKey, tilemapToolForKey, STROKE_LABEL } from '../src/features/tilemap/tilemapTools'
import { KEY_ACTIONS, keyConflicts, matchingAction, scopesOverlap } from '../src/features/keymap/studioKeymap'
import { editorPrefsStore } from '../src/features/options/editorPrefs'
import { getTilemapBrush, resetTilemapBrushForTests } from '../src/features/tilemap/tilemapBrushStore'
import { getBrush, resetBrushForTests } from '../src/features/landscape/landscapeBrushStore'
import { modeToolCommands } from '../src/features/commandPalette/modeToolCommands'
import { editModeToggle, nearestOf, targetSelectedMap } from '../src/features/viewport/editModes'

// Tilemap mode's tools on Landscape's pattern: one catalog the panel, the toolbar, the keys and the command palette
// read, keyed from the rebindable keymap in a scope of their own; Tab between Scene mode and the painting mode; and the
// painting mode painting the map the selection belongs to.

const press = (code: string, key = '', mods: { shift?: boolean; ctrl?: boolean } = {}) =>
  ({ code, key, ctrlKey: !!mods.ctrl, metaKey: false, shiftKey: !!mods.shift, altKey: false })

afterEach(() => { editorPrefsStore.set({ keyBindings: {} }) })

describe('the tilemap tool catalog', () => {
  it('keys every tool and turn from the keymap, in the tilemap scope, with no clash there', () => {
    const byId = new Map(KEY_ACTIONS.map(a => [a.id, a]))
    for (const t of [...TILEMAP_TOOLS, ...ORIENT_ACTIONS]) {
      const action = byId.get(t.keyAction)
      expect(action?.scope, t.id).toBe('tilemap')
      expect(action?.group, t.id).toBe('Tilemap')
      expect(keyConflicts().get(t.keyAction), t.id).toBeUndefined()
    }
    expect(Object.keys(STROKE_LABEL).sort()).toEqual(TILEMAP_TOOLS.map(t => t.id).sort())
  })

  it('reads the digits as Landscape does, by where the key sits', () => {
    expect(tilemapToolForKey(press('Digit1', '1'))).toBe('brush')
    expect(tilemapToolForKey(press('Digit5', '5'))).toBe('bucket')
    // AZERTY's digit row types symbols.
    expect(tilemapToolForKey(press('Digit2', 'é'))).toBe('eraser')
    expect(tilemapToolForKey(press('Digit3', '3'))).toBe('line')
    expect(tilemapToolForKey(press('Digit6', '6'))).toBe('select')
    expect(tilemapToolForKey(press('Digit0', '0'))).toBe('room')
    expect(orientForKey(press('KeyZ', 'z'))).toBe('rot90')
    // Ctrl+Z is Undo, never a turn.
    expect(orientForKey(press('KeyZ', 'z', { ctrl: true }))).toBeUndefined()
  })

  it('lets a mode reuse a key used elsewhere, and flags a clash inside the mode', () => {
    // The Brush's 1 is also Sculpt: Raise's: the two modes are never open at once.
    expect(scopesOverlap('tilemap', 'landscape.sculpt')).toBe(false)
    expect(scopesOverlap('landscape', 'landscape.sculpt')).toBe(true)
    expect(scopesOverlap(undefined, 'tilemap')).toBe(false)
    expect(keyConflicts().get('tileBrush')).toBeUndefined()
    // X flips in Tilemap mode whatever X is bound to outside it.
    editorPrefsStore.set({ keyBindings: { frame: 'KeyX' } })
    expect(keyConflicts().get('tileFlipX')).toBeUndefined()
    // Two tilemap actions on one key do clash.
    editorPrefsStore.set({ keyBindings: { tileEraser: 'Digit1' } })
    expect(keyConflicts().get('tileBrush')).toEqual(['tileEraser'])
    expect(tilemapToolForKey(press('Digit2', '2'))).toBeUndefined()
    expect(matchingAction(press('Digit1', '1'), ['tileEraser'])).toBe('tileEraser')
  })
})

describe('the painting modes in the command palette', () => {
  beforeEach(() => { resetTilemapBrushForTests(); resetBrushForTests() })

  it('offers each mode its own tools, with their live keys, and nothing elsewhere', () => {
    const tilemap = modeToolCommands('tilemap')
    expect(tilemap.map(c => c.label)).toEqual([...[...TILEMAP_TOOLS, ...ORIENT_ACTIONS].map(t => t.label), 'Reset turn'])
    expect(tilemap.find(c => c.id === 'tilemap/bucket')?.shortcut).toBe('5')
    editorPrefsStore.set({ keyBindings: { tileBucket: 'KeyB' } })
    expect(modeToolCommands('tilemap').find(c => c.id === 'tilemap/bucket')?.shortcut).toBe('B')
    expect(modeToolCommands('landscape').some(c => c.path === 'Landscape ▸ Sculpt' && c.label === 'Erode')).toBe(true)
    expect(modeToolCommands('scene')).toEqual([])
  })

  it('runs as the keys do', () => {
    const run = (mode: 'tilemap' | 'landscape', id: string) => modeToolCommands(mode).find(c => c.id === id)!.run()
    run('tilemap', 'tilemap/bucket')
    expect(getTilemapBrush().tool).toBe('bucket')
    run('tilemap', 'tilemap/flipX')
    run('tilemap', 'tilemap/flipX')
    run('tilemap', 'tilemap/rot90')
    // Turns are actions on what is there: two flips undo each other, and a quarter turn clockwise is Tiled's
    // diagonal flip followed by the mirror across.
    expect(getTilemapBrush().orient).toEqual({ flipX: true, flipY: false, rot90: true })
    run('tilemap', 'tilemap/resetTurn')
    expect(getTilemapBrush().orient).toEqual({ flipX: false, flipY: false, rot90: false })
    run('landscape', 'landscape/paint/erase')
    expect([getBrush().mode, getBrush().paintTool]).toEqual(['paint', 'erase'])
  })
})

describe('Tab between Scene mode and the painting mode', () => {
  const base = { tabKind: 'scene', isPlayMode: false, featureOn: () => true } as const

  it('goes to Tilemap in 2D and Landscape in 3D, and back', () => {
    expect(editModeToggle({ ...base, mode: 'scene', dimension: '2D' })).toBe('tilemap')
    expect(editModeToggle({ ...base, mode: 'tilemap', dimension: '2D' })).toBe('scene')
    expect(editModeToggle({ ...base, mode: 'scene', dimension: '3D' })).toBe('landscape')
    expect(editModeToggle({ ...base, mode: 'landscape', dimension: '3D' })).toBe('scene')
  })

  it('does nothing in Play, in a template tab, from another mode, or with the feature off', () => {
    expect(editModeToggle({ ...base, mode: 'scene', dimension: '2D', isPlayMode: true })).toBeNull()
    expect(editModeToggle({ ...base, mode: 'template', dimension: '2D', tabKind: 'template' })).toBeNull()
    expect(editModeToggle({ ...base, mode: 'ui', dimension: '2D' })).toBeNull()
    expect(editModeToggle({ ...base, mode: 'scene', dimension: '2D', featureOn: m => m !== 'tilemap' })).toBeNull()
    // Leaving is always allowed.
    expect(editModeToggle({ ...base, mode: 'tilemap', dimension: '2D', featureOn: () => false })).toBe('scene')
  })
})

describe('the painting mode paints the selected map', () => {
  beforeEach(() => resetTilemapBrushForTests())
  const scenes: Scene[] = []
  afterEach(() => { while (scenes.length) scenes.pop()!.dispose() })

  it('takes the selected tilemap, or the nearest one above the selection', () => {
    const scene = new Scene()
    scenes.push(scene)
    const a = new TilemapNode('A', new Tilemap({ kind: 'orthogonal', cellWidth: 1, cellHeight: 1 }))
    const b = new TilemapNode('B', new Tilemap({ kind: 'orthogonal', cellWidth: 1, cellHeight: 1 }))
    scene.addNode(a)
    scene.addNode(b)
    const prop = new Node('Torch')
    b.addChild(prop)
    const landscape = { current: { activeLandscapeId: null as string | null } }
    const events: string[] = []
    expect(targetSelectedMap(scene, prop.id, 'tilemap', landscape, e => events.push(e))).toBe(true)
    expect(getTilemapBrush().activeTilemapId).toBe(b.id)
    expect(targetSelectedMap(scene, a.id, 'tilemap', landscape, e => events.push(e))).toBe(true)
    expect(getTilemapBrush().activeTilemapId).toBe(a.id)
    // Nothing selected, or nothing under a map: the mode keeps the map it painted.
    expect(targetSelectedMap(scene, null, 'tilemap', landscape, e => events.push(e))).toBe(false)
    expect(getTilemapBrush().activeTilemapId).toBe(a.id)
    expect(events).toEqual([])
    expect(nearestOf(prop, (n): n is LandscapeNode => n instanceof LandscapeNode)).toBeNull()
  })
})
