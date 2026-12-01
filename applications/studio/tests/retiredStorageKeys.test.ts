import { describe, it, expect } from 'vitest'
import { dropRetiredLsKeys } from '../src/utils/lsScope'

// What older versions of Studio stored per project and nothing reads any more goes at startup: the remembered WebGPU
// pipelines (`cleo_pipeline_recipes`, up to 600 per project) took up the origin's quota for nothing once a project
// builds only what its scene uses.

function storage(keys: string[]) {
  const items = new Map(keys.map(k => [k, 'x']))
  return {
    get length() { return items.size },
    key: (i: number) => [...items.keys()][i] ?? null,
    removeItem: (k: string) => { items.delete(k) },
    keys: () => [...items.keys()],
  }
}

describe('retired storage keys', () => {
  it("removes every project's remembered pipelines, and nothing else", () => {
    const s = storage(['p:A:cleo_pipeline_recipes', 'p:B:cleo_pipeline_recipes', 'p:A:cleo_dock_layout_v5',
                       'cleo_pipeline_recipes_note', 'cleo_renderer_backend', 'p:A:cleo_pipeline_recipes_v2'])
    expect(dropRetiredLsKeys(s)).toBe(2)
    expect(s.keys()).toEqual(['p:A:cleo_dock_layout_v5', 'cleo_pipeline_recipes_note', 'cleo_renderer_backend',
                              'p:A:cleo_pipeline_recipes_v2'])
    expect(dropRetiredLsKeys(s)).toBe(0)
  })

  it('does nothing without storage', () => {
    const broken = { get length(): number { throw new Error('denied') }, key: () => null, removeItem: () => {} }
    expect(dropRetiredLsKeys(broken)).toBe(0)
  })
})
