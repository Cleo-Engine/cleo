import { describe, it, expect } from 'vitest'
import { prefabClosure } from '../src/features/prefabs/pack'
import { ID, hex, project } from './support/prefabFixture'

// A List makes its entries from a template it names (its Item template), by NAME: a prefab whose template holds a
// List carries that template, or it installs a list that can make nothing.

describe('prefab closure and a List', () => {
  function withList(itemTemplate: string) {
    const p = project()
    const bar = {
      id: hex(30), name: 'Bar', nodeJson: {
        id: hex(31), name: 'Bar', type: 'uiRoot', children: [
          { id: hex(32), name: 'Views', type: 'uiList', ui: { itemTemplate, gap: 6, direction: 'row' }, children: [] },
        ],
      }, scripts: {},
    }
    const button = { id: hex(33), name: 'View Button', nodeJson: { id: hex(34), name: 'View Button', type: 'uiButton', children: [] }, scripts: {} }
    ;(p.libraries.templates as any[]).push(bar, button)
    return p
  }

  it('carries the template a List makes its entries from', () => {
    const c = prefabClosure(withList('View Button'), [hex(30)], 'test.bar')
    const keys = c.own.map(a => `${a.kind}:${a.id}`)
    expect(keys).toContain(`template:${hex(33)}`)
    expect(keys).not.toContain(`template:${ID.unused}`)
    expect(c.unknownTemplateNames).toEqual([])
  })

  it('names an item template the project does not have', () => {
    const c = prefabClosure(withList('Gone Button'), [hex(30)], 'test.bar')
    expect(c.unknownTemplateNames).toEqual(['Gone Button'])
  })
})
