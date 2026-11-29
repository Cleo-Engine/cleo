import { describe, it, expect, afterEach } from 'vitest'
import { CleoEngine, HistoryManager, Node, Scene } from 'cleo'
import type { SceneChange } from 'cleo'
import { structureEntry } from '../src/utils/historyRecording'
import { TEMPLATE_ID_VAR } from '../src/utils/templates'
import { OVERRIDES_VAR } from '../src/utils/templateOverrides'
import { copyNodes, pasteNodes, duplicateNodes, clearCopiedNodes, hasCopiedNodes } from '../src/utils/nodeClipboard'

/** The Scene panel's copy, paste and duplicate: fresh ids, the copy beside its original, one undo step. */

const scenes: Scene[] = []
let listener: ((e: SceneChange) => void) | null = null
afterEach(() => {
  if (listener) CleoEngine.eventEmitter.off('SCENE_CHANGED', listener)
  listener = null
  clearCopiedNodes()
  while (scenes.length) scenes.pop()!.dispose()
})

function recordedScene() {
  const scene = new Scene()
  scenes.push(scene)
  const history = new HistoryManager({ limit: 200, coalesceMs: 0 })
  listener = (e: SceneChange) => {
    const step = structureEntry(e, scene)
    if (step) history.push({ ...step, time: Date.now() })
  }
  CleoEngine.eventEmitter.on('SCENE_CHANGED', listener)
  return { scene, history, maps: { scripts: new Map<string, string>() } }
}

const names = (n: Node) => n.children.map(c => c.name).filter(x => !x.startsWith('__'))

describe('Duplicate', () => {
  it('puts a copy with fresh ids right after the original, numbered, in one undo step', async () => {
    const { scene, history, maps } = recordedScene()
    const crate = new Node('Crate').setPosition([1, 2, 3])
    crate.addChild(new Node('Lid'))
    const barrel = new Node('Barrel')
    scene.addNode(crate)
    scene.addNode(barrel)
    const depth = history.depth

    const [copy] = await duplicateNodes([crate], maps, [], history)

    expect(names(scene.root)).toEqual(['Crate', 'Crate 2', 'Barrel'])
    expect(copy.id).not.toBe(crate.id)
    expect(copy.children[0].name).toBe('Lid')
    expect(copy.children[0].id).not.toBe(crate.children[0].id)
    expect(Array.from(copy.position)).toEqual([1, 2, 3])
    expect(copy.getVariable(TEMPLATE_ID_VAR)).toBeUndefined()
    expect(history.depth).toBe(depth + 1)

    history.undo()
    expect(names(scene.root)).toEqual(['Crate', 'Barrel'])
  })

  it('keeps a placed template copy one, with its overrides and its new name recorded', async () => {
    const { scene, history, maps } = recordedScene()
    const placed = new Node('Torch')
    placed.setVariable(TEMPLATE_ID_VAR, 'tpl-torch', 'string')
    placed.setVariable(OVERRIDES_VAR, JSON.stringify({ '': { name: 'Torch' } }), 'string')
    scene.addNode(placed)

    const [copy] = await duplicateNodes([placed], maps, [], history)

    expect(copy.name).toBe('Torch 2')
    expect(copy.getVariable(TEMPLATE_ID_VAR)).toBe('tpl-torch')
    expect(JSON.parse(copy.getVariable(OVERRIDES_VAR) as string)['']?.name).toBe('Torch 2')
  })
})

describe('Copy and paste', () => {
  it('pastes what was copied under another parent, as often as asked', async () => {
    const { scene, history, maps } = recordedScene()
    const lamp = new Node('Lamp')
    const room = new Node('Room')
    scene.addNode(lamp)
    scene.addNode(room)
    expect(hasCopiedNodes()).toBe(false)
    await copyNodes([lamp], maps, [])
    expect(hasCopiedNodes()).toBe(true)

    const [a] = pasteNodes(room, maps, history)
    const [b] = pasteNodes(room, maps, history)
    expect(names(room)).toEqual(['Lamp', 'Lamp 2'])
    expect(a.id).not.toBe(b.id)
    history.undo()
    expect(names(room)).toEqual(['Lamp'])
  })
})
