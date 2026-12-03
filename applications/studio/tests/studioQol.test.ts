import { describe, it, expect, afterEach } from 'vitest'
import { quat, vec3 } from 'gl-matrix'
import { HistoryManager, Node, Scene } from 'cleo'
import {
  bindingOf, chordOfEvent, formatChord, keyConflicts, matchesKey, parseChord,
} from '../src/features/keymap/studioKeymap'
import { editorPrefsStore } from '../src/features/options/editorPrefs'
import { planAlign, planDistribute } from '../src/utils/alignNodes'
import { clearCopiedTransform, copiedTransformFrom, copyTransform, pasteTransform } from '../src/utils/transformClipboard'
import { LOCK_VAR, isLocked, isLockedSelf, setLocked } from '../src/utils/nodeLock'
import { canStepSelection, clearSelectionHistory, recordSelection, stepSelection } from '../src/features/sceneInspector/selectionHistory'
import { directionOnSphere, projectOnSphere, quatFacing } from '../src/utils/sunDirection'
import { applyWorldMoves } from '../src/utils/multiTransform'

const key = (code: string, mods: Partial<{ ctrl: boolean; shift: boolean; alt: boolean; meta: boolean }> = {}, k?: string) =>
  ({ code, key: k, ctrlKey: !!mods.ctrl, metaKey: !!mods.meta, shiftKey: !!mods.shift, altKey: !!mods.alt })

const scenes: Scene[] = []
afterEach(() => { while (scenes.length) scenes.pop()!.dispose(); editorPrefsStore.set({ keyBindings: {} }) })
const scene = () => { const s = new Scene(); scenes.push(s); return s }
const close = (a: ArrayLike<number>, b: ArrayLike<number>, d = 4) => Array.from(b).forEach((v, i) => expect(a[i]).toBeCloseTo(v, d))

describe('the keymap', () => {
  it('reads and writes chords, modifiers in order', () => {
    expect(parseChord('Ctrl+Shift+KeyC')).toEqual({ code: 'KeyC', ctrl: true, shift: true, alt: false })
    expect(parseChord('Hyper+KeyC')).toBeNull()
    expect(parseChord('ShiftLeft')).toBeNull()
    expect(formatChord({ code: 'KeyH', ctrl: false, shift: true, alt: true })).toBe('Shift+Alt+KeyH')
    expect(chordOfEvent(key('ShiftLeft', { shift: true }))).toBeNull()
    expect(chordOfEvent(key('KeyD', { meta: true }))).toEqual({ code: 'KeyD', ctrl: true, shift: false, alt: false })
  })

  it('matches exactly the bound modifiers, a letter by what it types too, and follows a rebinding', () => {
    expect(matchesKey(key('KeyD', { ctrl: true }), 'duplicate')).toBe(true)
    expect(matchesKey(key('KeyD', { ctrl: true, shift: true }), 'duplicate')).toBe(false)
    expect(matchesKey(key('KeyH', { shift: true }), 'isolate')).toBe(true)
    expect(matchesKey(key('KeyH', { shift: true }), 'hide')).toBe(false)
    // AZERTY: the key at Q types "a".
    expect(matchesKey(key('KeyQ', { ctrl: true }, 'a'), 'selectAll')).toBe(true)
    editorPrefsStore.set({ keyBindings: { frame: 'KeyG', hide: '' } })
    expect(matchesKey(key('KeyG'), 'frame')).toBe(true)
    expect(matchesKey(key('KeyF'), 'frame')).toBe(false)
    expect(bindingOf('hide')).toBeNull()
  })

  it('flags two actions on one chord', () => {
    editorPrefsStore.set({ keyBindings: { frame: 'KeyW' } })
    expect(keyConflicts().get('frame')).toEqual(['gizmoMove'])
    expect(keyConflicts().get('drop')).toBeUndefined()
  })
})

describe('align and distribute', () => {
  it('lines the nodes up with the first and spreads them evenly between the outermost', () => {
    const s = scene()
    const a = new Node('A').setPosition([0, 0, 0]), b = new Node('B').setPosition([3, 2, 1]), c = new Node('C').setPosition([10, 5, 0])
    for (const n of [a, b, c]) s.addNode(n)
    s.root.updateTransforms(null)
    const align = planAlign([a, b, c], a, 1)
    expect(align.map(m => [m.node.name, m.delta[1]])).toEqual([['B', -2], ['C', -5]])
    const spread = planDistribute([c, a, b], 0)
    expect(spread.map(m => [m.node.name, m.delta[0]])).toEqual([['B', 2]])
    expect(planDistribute([a, b], 0)).toEqual([])
    const history = new HistoryManager({ limit: 20, coalesceMs: 0 })
    applyWorldMoves(history, s, 'Align', align)
    s.root.updateTransforms(null)
    expect(b.worldPosition[1]).toBeCloseTo(0)
    history.undo()
    expect(b.position[1]).toBeCloseTo(2)
  })
})

describe('copy and paste transform', () => {
  it('puts nodes where the copied one stands in the world, even under another parent, as one step', () => {
    const s = scene()
    const from = new Node('From').setPosition([5, 1, 2]).setRotation([0, 90, 0]).setScale([2, 2, 2])
    const parent = new Node('Parent').setPosition([10, 0, 0])
    const to = new Node('To')
    s.addNode(from); s.addNode(parent); parent.addChild(to)
    s.root.updateTransforms(null)
    clearCopiedTransform()
    copyTransform(from)
    expect(copiedTransformFrom()).toBe('From')
    const history = new HistoryManager({ limit: 20, coalesceMs: 0 })
    expect(pasteTransform([to], history, s)).toBe(true)
    s.root.updateTransforms(null)
    close(to.worldPosition, [5, 1, 2])
    close(to.scale, [2, 2, 2])
    history.undo()
    close(to.position, [0, 0, 0])
  })
})

describe('locking', () => {
  it('locks a node and what is under it against picking, as one step', () => {
    const s = scene()
    const wall = new Node('Wall'), brick = new Node('Brick')
    s.addNode(wall); wall.addChild(brick)
    const history = new HistoryManager({ limit: 20, coalesceMs: 0 })
    const changed: string[] = []
    expect(setLocked([wall], true, history, s, n => changed.push(n.name))).toBe(true)
    expect(isLockedSelf(wall)).toBe(true)
    expect(isLocked(brick)).toBe(true)
    expect(isLockedSelf(brick)).toBe(false)
    expect(setLocked([wall], true, history, s, () => {})).toBe(false)
    history.undo()
    expect(wall.getVariable(LOCK_VAR)).toBeUndefined()
    expect(changed).toEqual(['Wall', 'Wall'])
  })
})

describe('selection history', () => {
  it('steps back and forward, skips what is gone, and drops what was ahead on a new selection', () => {
    clearSelectionHistory()
    const live = new Set(['a', 'b', 'c'])
    const applied: string[][] = []
    const apply = (e: { ids: string[] }) => { applied.push(e.ids); recordSelection({ ids: e.ids, primary: e.ids[e.ids.length - 1] }) }
    recordSelection({ ids: ['a'], primary: 'a' })
    recordSelection({ ids: ['a'], primary: 'a' })
    recordSelection({ ids: [], primary: null })
    recordSelection({ ids: ['b'], primary: 'b' })
    recordSelection({ ids: ['c'], primary: 'c' })
    expect(canStepSelection(1)).toBe(false)
    live.delete('b')
    stepSelection(-1, id => live.has(id), apply)
    expect(applied).toEqual([['a']])
    expect(canStepSelection(1)).toBe(true)
    live.add('b')
    stepSelection(1, id => live.has(id), apply)
    expect(applied[1]).toEqual(['b'])
    recordSelection({ ids: ['a', 'b'], primary: 'b' })
    expect(canStepSelection(1)).toBe(false)
  })
})

describe('aiming from the sun widget', () => {
  it('turns a point on the sphere back into the direction it shows', () => {
    const view = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
    const d = directionOnSphere(view, 0.3, -0.4)
    const p = projectOnSphere(view, d)
    expect(p.x).toBeCloseTo(0.3)
    expect(p.y).toBeCloseTo(-0.4)
    expect(p.front).toBe(true)
    // Outside the sphere: on its rim.
    const rim = directionOnSphere(view, 2, 0)
    close(rim, [1, 0, 0])
  })

  it('aims a node\'s forward along a direction, straight down included', () => {
    for (const f of [[0, -1, 0], [1, 0, 0], [0.3, -0.8, 0.52], [0, 1, 0]]) {
      const n = vec3.normalize(vec3.create(), f as vec3)
      const q = quatFacing(n) as unknown as quat
      close(vec3.transformQuat(vec3.create(), [0, 0, 1], q), n)
    }
  })
})
