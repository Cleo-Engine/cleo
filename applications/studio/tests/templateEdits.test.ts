import { describe, it, expect, afterEach } from 'vitest'
import { quat } from 'gl-matrix'
import { CleoEngine, HistoryManager, Node, Scene } from 'cleo'
import type { SceneChange } from 'cleo'
import { structureEntry } from '../src/utils/historyRecording'
import { TEMPLATE_ID_VAR, buildTemplateFromNode, instantiateTemplate, type Template } from '../src/utils/templates'
import { reinstantiate } from '../src/utils/sceneResync'
import { cascadeFrom, createVariant } from '../src/utils/templateVariants'
import { captureNodes } from '../src/utils/nodeClipboard'
import {
  addToTemplateRefusal, ejectRefusal, placeEjected, recordTemplateAdd, relativePose, templateChildFrom, withChildAdded,
  wouldNest,
} from '../src/utils/templateEdits'

/**
 * Changing a template from outside its tab: a scene node dropped onto a placed copy joins the template, so every
 * copy gets it where it stood relative to that copy; a node ejected in the template's tab leaves it for the scene.
 */

const scenes: Scene[] = []
let listener: ((e: SceneChange) => void) | null = null
afterEach(() => {
  if (listener) CleoEngine.eventEmitter.off('SCENE_CHANGED', listener)
  listener = null
  while (scenes.length) scenes.pop()!.dispose()
})

function recordedScene() {
  const scene = new Scene()
  scenes.push(scene)
  const history = new HistoryManager({ limit: 200, coalesceMs: 0 })
  listener = (e: SceneChange) => {
    if (history.suspended) return
    const step = structureEntry(e, scene)
    if (step) history.push({ ...step, time: Date.now() })
  }
  CleoEngine.eventEmitter.on('SCENE_CHANGED', listener)
  return { scene, history, maps: { scripts: new Map<string, string>() } }
}

const names = (n: Node) => n.children.map(c => c.name).filter(x => !x.startsWith('__'))
// Within a millimetre: a pose goes through Euler degrees (what a template stores) and 32-bit floats.
const near = (a: ArrayLike<number>, b: number[]) => b.forEach((v, i) => expect(a[i]).toBeCloseTo(v, 2))

/** A Barrel template (a root with a Lid), and a copy of it placed in `scene` at `at`. */
async function barrel(scene: Scene, maps: { scripts: Map<string, string> }, at: [number, number, number]) {
  const src = new Node('Barrel')
  src.addChild(new Node('Lid').setPosition([0, 1, 0]))
  const template: Template = { ...(await buildTemplateFromNode(src, maps)), id: 'tpl-barrel' }
  const id = instantiateTemplate(template, scene.root, maps)
  const copy = scene.getNodeById(id)!
  copy.setPosition(at)
  return { template, copy }
}

describe('a node dropped onto a placed copy', () => {
  it('joins its template where it stood relative to the copy, so a rebuilt copy has it', async () => {
    const { scene, maps } = recordedScene()
    const { template, copy } = await barrel(scene, maps, [10, 0, 0])
    copy.setQuaternion(quat.setAxisAngle(quat.create(), [0, 1, 0], Math.PI / 2) as any)
    const crate = new Node('Crate').setPosition([10, 2, -3])
    crate.addChild(new Node('Strap'))
    scene.addNode(crate)

    const child = await templateChildFrom(crate, template, relativePose(crate, copy), maps)
    const updated = withChildAdded(template, [template], child)

    expect(updated.nodeJson.children.map((c: any) => c.name)).toEqual(['Lid', 'Crate'])
    expect(child.nodeJson.id).not.toBe(crate.id)
    expect(child.nodeJson.children[0].id).not.toBe(crate.children[0].id)
    // A quarter turn about Y takes the copy's local +X to world -Z: 3 to -Z is 3 along its local X.
    near(child.nodeJson.position, [3, 2, 0])
    expect(template.nodeJson.children).toHaveLength(1)

    const rebuilt = reinstantiate(scene, copy, maps, parent => instantiateTemplate(updated, parent, maps))!
    expect(names(rebuilt)).toEqual(['Lid', 'Crate'])
    rebuilt.updateTransforms()
    const placed = rebuilt.children.find(c => c.name === 'Crate')!
    near(relativePose(placed, null).position, [10, 2, -3])
    expect(names(placed)).toEqual(['Strap'])
  })

  it('takes a name of its own beside the template root\'s children, and keeps its scripts under its new ids', async () => {
    const { scene, maps } = recordedScene()
    const { template, copy } = await barrel(scene, maps, [0, 0, 0])
    const lid = new Node('Lid')
    scene.addNode(lid)
    maps.scripts.set(lid.id, 'export default class {}')

    const child = await templateChildFrom(lid, template, relativePose(lid, copy), maps)

    expect(child.nodeJson.name).toBe('Lid 2')
    expect(child.scripts).toEqual({ [child.nodeJson.id]: 'export default class {}' })
  })

  it('stays a copy of its own template when it is one', async () => {
    const { scene, maps } = recordedScene()
    const { template, copy } = await barrel(scene, maps, [0, 0, 0])
    const torch = new Node('Torch')
    torch.setVariable(TEMPLATE_ID_VAR, 'tpl-torch', 'string')
    scene.addNode(torch)

    const child = await templateChildFrom(torch, template, relativePose(torch, copy), maps)

    expect(child.nodeJson.variables[TEMPLATE_ID_VAR].value).toBe('tpl-torch')
  })

  it('joins a VARIANT as a subtree of its own: the base is untouched, and the variant keeps it when the base changes', async () => {
    const { scene, maps } = recordedScene()
    const { template: base, copy } = await barrel(scene, maps, [0, 0, 0])
    const variant = createVariant(base, 'Red Barrel', 'tpl-red')
    copy.setVariable(TEMPLATE_ID_VAR, variant.id, 'string')
    const crate = new Node('Crate')
    scene.addNode(crate)

    const updated = withChildAdded(variant, [base, variant], await templateChildFrom(crate, variant, relativePose(crate, copy), maps))

    expect(updated.variant?.diff.added.map(a => a.node.name)).toEqual(['Crate'])
    expect(updated.nodeJson.children.map((c: any) => c.name)).toEqual(['Lid', 'Crate'])
    expect(base.nodeJson.children.map((c: any) => c.name)).toEqual(['Lid'])

    const editedBase: Template = { ...base, nodeJson: { ...base.nodeJson, children: [...base.nodeJson.children, { ...base.nodeJson.children[0], id: 'x', name: 'Hoop' }] } }
    const [followed] = cascadeFrom([editedBase, updated], base.id)
    // An added subtree keeps its place among the base's children (after Lid), the base's new one after it.
    expect(followed.nodeJson.children.map((c: any) => c.name)).toEqual(['Lid', 'Crate', 'Hoop'])
  })

  it('is one undo step: undone, the template goes back first and then the node comes back where it was', async () => {
    const { scene, history, maps } = recordedScene()
    const { template, copy } = await barrel(scene, maps, [0, 0, 0])
    const crate = new Node('Crate')
    scene.addNode(crate)
    const updated = withChildAdded(template, [template], await templateChildFrom(crate, template, relativePose(crate, copy), maps))
    const log: string[] = []
    const apply = (t: Template) => log.push(`${t === updated ? 'with' : 'without'} Crate, Crate in scene: ${!!scene.getNodeById(crate.id)}`)
    const depth = history.depth

    recordTemplateAdd(scene, [crate], history, apply, template, updated, 'Add Crate to Barrel')

    expect(history.depth).toBe(depth + 1)
    expect(scene.getNodeById(crate.id)).toBeUndefined()
    history.undo()
    expect(scene.getNodeById(crate.id)).toBe(crate)
    history.redo()
    expect(scene.getNodeById(crate.id)).toBeUndefined()
    expect(log).toEqual([
      'with Crate, Crate in scene: false',
      'without Crate, Crate in scene: false',
      'with Crate, Crate in scene: false',
    ])
  })
})

describe('what cannot be added to a template', () => {
  const T = (id: string, children: any[] = [], variant?: string): Template => ({
    id, name: id, scripts: {}, nodeJson: { id: `${id}-root`, name: id, type: 'Node', children },
    ...(variant ? { variant: { baseTemplateId: variant, diff: { version: 2, nodes: {}, added: [], removed: [], scripts: {} } } } : {}),
  })
  const copyOf = (id: string) => ({ id: `c-${id}`, name: id, type: 'Node', children: [], variables: { [TEMPLATE_ID_VAR]: { type: 'string', value: id } } })

  it('reads a copy of the template, of a variant of it, or of one holding it, as the template inside itself', () => {
    const library = [T('barrel'), T('red', [], 'barrel'), T('cart', [copyOf('barrel')]), T('shed', [copyOf('cart')]), T('lamp')]
    expect(wouldNest(library, 'barrel', 'barrel')).toBe(true)
    expect(wouldNest(library, 'red', 'barrel')).toBe(true)
    expect(wouldNest(library, 'shed', 'barrel')).toBe(true)
    expect(wouldNest(library, 'lamp', 'barrel')).toBe(false)
    expect(wouldNest(library, 'barrel', 'red')).toBe(false)
  })

  it('refuses the copy itself, what holds it, what is inside a copy, and a copy that would hold its own template', () => {
    const scene = new Scene()
    scenes.push(scene)
    const library = [T('barrel'), T('cart', [copyOf('barrel')])]
    const yard = new Node('Yard')
    const copy = new Node('Barrel')
    copy.setVariable(TEMPLATE_ID_VAR, 'barrel', 'string')
    yard.addChild(copy)
    const other = new Node('Other Barrel')
    other.setVariable(TEMPLATE_ID_VAR, 'barrel', 'string')
    const inside = new Node('Inside')
    other.addChild(inside)
    const cart = new Node('Cart')
    cart.setVariable(TEMPLATE_ID_VAR, 'cart', 'string')
    const crate = new Node('Crate')
    scene.addNode(yard); scene.addNode(other); scene.addNode(cart); scene.addNode(crate)

    expect(addToTemplateRefusal([crate], copy, library)).toBeNull()
    expect(addToTemplateRefusal([yard], copy, library)).toMatch(/holds this copy/)
    expect(addToTemplateRefusal([inside], copy, library)).toMatch(/inside a placed template/)
    expect(addToTemplateRefusal([other], copy, library)).toMatch(/cannot hold itself/)
    expect(addToTemplateRefusal([cart], copy, library)).toMatch(/holds "barrel"/)
    copy.setVariable(TEMPLATE_ID_VAR, 'gone', 'string')
    expect(addToTemplateRefusal([crate], copy, library)).toBe('Its template is gone')
  })
})

describe('ejecting a node in a template\'s tab', () => {
  it('refuses the root and the insides of a placed copy, not the copy itself', () => {
    const root = new Node('Street')
    const lamp = new Node('Lamp')
    const cart = new Node('Cart')
    cart.setVariable(TEMPLATE_ID_VAR, 'cart', 'string')
    const wheel = new Node('Wheel')
    cart.addChild(wheel)
    root.addChild(lamp); root.addChild(cart)
    expect(ejectRefusal(root, root)).toBe('The root is the template')
    expect(ejectRefusal(lamp, root)).toBeNull()
    expect(ejectRefusal(cart, root)).toBeNull()
    expect(ejectRefusal(wheel, root)).toMatch(/Inside "Cart", a placed copy/)
  })

  it('places it in the scene as it stood in the template, a nested copy still a copy', async () => {
    const { scene: tab, maps } = recordedScene()
    const root = new Node('Street').setPosition([100, 0, 0])
    tab.addNode(root)
    const cart = new Node('Cart').setPosition([2, 0, 5])
    cart.setVariable(TEMPLATE_ID_VAR, 'tpl-cart', 'string')
    cart.addChild(new Node('Wheel'))
    root.addChild(cart)
    const [copied] = await captureNodes([cart], maps, [])
    const pose = relativePose(cart, root)

    const main = new Scene()
    scenes.push(main)
    main.addNode(new Node('Cart'))
    const placed = placeEjected(copied, main.root, maps, pose)!

    expect(placed.name).toBe('Cart 2')
    expect(placed.getVariable(TEMPLATE_ID_VAR)).toBe('tpl-cart')
    expect(names(placed)).toEqual(['Wheel'])
    near(placed.position, [2, 0, 5])
    expect(placed.id).not.toBe(cart.id)
  })
})
