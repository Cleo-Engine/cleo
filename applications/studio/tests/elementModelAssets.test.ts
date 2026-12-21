import { describe, it, expect } from 'vitest'
import {
  bindsElementModelContent, findElementModelAsset, isElementModelAsset, libraryElementModelResolver, shippedElementModels,
} from '../src/utils/elementModelAssets'

// The library's Element Models a Data Binding names by id or name: found in Studio's library for Play, and shipped
// with a published application only when a scene or a template binds an Element Model's content.

const elementModel = (n: number) => ({ type: 'elementModel', name: 'm', elementModel: { models: [{ geometry: {} }], ranges: [], elements: { globalIds: Array(n).fill('x') } } })
const library = [
  { id: 'a', name: 'Duplex', nodeJson: elementModel(3) },
  { id: 'b', name: 'Office', nodeJson: elementModel(5) },
  { id: 'c', name: 'Crate', nodeJson: { type: 'node', children: [{ type: 'model' }] } },
  { id: 'd', name: 'Duplex', nodeJson: elementModel(7) },
]
const bound = { name: 'root', children: [{ type: 'elementModel', name: 'Model', children: [{ type: 'dataBinding', mode: 'asset', field: 'asset' }] }] }
const unbound = { name: 'root', children: [{ type: 'elementModel', name: 'Model', children: [{ type: 'dataBinding', field: 'temp' }] }] }

describe('Element Model assets', () => {
  it('are the model assets whose node is an Element Model, found by id, then by the first of a name', () => {
    expect(library.map(isElementModelAsset)).toEqual([true, true, false, true])
    expect(findElementModelAsset(library, 'b')?.name).toBe('Office')
    expect(findElementModelAsset(library, 'Duplex')?.id).toBe('a')
    expect(findElementModelAsset(library, 'Crate')).toBeUndefined()
  })

  it('resolve from the library as it is when a binding asks', async () => {
    const models = [...library]
    const resolve = libraryElementModelResolver(() => models)
    expect(((await resolve('Office')) as any).elements.globalIds).toHaveLength(5)
    models.splice(1, 1)
    expect(await resolve('Office')).toBeNull()
  })

  it('ship, every one, only when a scene or template binds an Element Model\'s content', () => {
    expect(bindsElementModelContent(bound)).toBe(true)
    expect(bindsElementModelContent(unbound)).toBe(false)
    expect(shippedElementModels([unbound], library)).toEqual([])
    const shipped = shippedElementModels([unbound, { node: bound }].map(r => ('node' in r ? r.node : r)), library)
    expect(shipped.map(m => m.id)).toEqual(['a', 'b', 'd'])
    // Its Element Model alone, in a node of its own: packing it moves nothing out of the library's.
    expect(shipped[0].node).toEqual({ type: 'elementModel', name: 'Duplex', elementModel: library[0].nodeJson.elementModel })
    expect(shipped[0].node).not.toBe(library[0].nodeJson)
  })
})
