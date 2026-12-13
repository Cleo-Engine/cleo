import { describe, it, expect, afterEach } from 'vitest'
import {
  actionTargets, clickedSelection, panelSelection, selectSet, setPanelSelection, subscribePanelSelection,
} from '../src/features/sceneInspector/panelSelection'

// Studio's selection set: every selected node, the selected node (SELECT_NODE) its primary.

afterEach(() => setPanelSelection([], 'studio'))

describe('the selection set', () => {
  it('tells its listeners of a change, and only of a change', () => {
    const heard: [readonly string[], string][] = []
    const off = subscribePanelSelection((ids, source) => heard.push([ids, source]))
    setPanelSelection(['a', 'b'], 'studio')
    setPanelSelection(['a', 'b'], 'studio')
    setPanelSelection(['b'])
    off()
    setPanelSelection(['c'])
    expect(heard).toEqual([[['a', 'b'], 'studio'], [['b'], 'panel']])
    expect(panelSelection()).toEqual(['c'])
  })

  it('acts on the whole set when it holds the selected node, else on that node alone', () => {
    setPanelSelection(['a', 'b'])
    expect(actionTargets('b')).toEqual(['a', 'b'])
    expect(actionTargets('z')).toEqual(['z'])
    expect(actionTargets(null)).toEqual([])
  })

  it('sets the list before selecting its primary, so the selected node is already in it', () => {
    const emitted: unknown[] = []
    let setWhenEmitted: readonly string[] = []
    selectSet({ emit: (_e: string, id: unknown) => { emitted.push(id); setWhenEmitted = panelSelection() } }, ['a', 'b', 'a'], 'a')
    expect(emitted).toEqual(['a'])
    expect(setWhenEmitted).toEqual(['a', 'b'])
    selectSet({ emit: (_e: string, id: unknown) => emitted.push(id) }, ['c', 'd'])
    expect(emitted).toEqual(['a', 'd']) // no primary given: the last
    selectSet({ emit: (_e: string, id: unknown) => emitted.push(id) }, [])
    expect(emitted).toEqual(['a', 'd', null])
  })

  it('toggles a node in and out with Ctrl and adds it with Shift', () => {
    expect(clickedSelection(['a'], 'b', 'toggle')).toEqual({ ids: ['a', 'b'], primary: 'b' })
    expect(clickedSelection(['a', 'b'], 'b', 'toggle')).toEqual({ ids: ['a'], primary: 'a' })
    expect(clickedSelection(['a'], 'a', 'toggle')).toEqual({ ids: [], primary: null })
    expect(clickedSelection(['a', 'b'], 'a', 'add')).toEqual({ ids: ['a', 'b'], primary: 'a' })
    expect(clickedSelection([], 'a', 'add')).toEqual({ ids: ['a'], primary: 'a' })
  })
})
