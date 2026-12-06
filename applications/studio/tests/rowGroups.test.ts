import { describe, it, expect, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync, readdirSync } from 'fs'
import { join } from 'path'
import { Sprite, SpriteNode, declarationOf, declaredClasses } from 'cleo'
import { frameOf, parseDocs, resolveTerm, slugify, type DocFrame } from '@cleo/app-kit/docs/parseDocs'

// Row groups (features/properties/rowGroups.ts): declared properties drawn as one row. A sprite's pivot has its nine
// points before its numbers, and its two flips are one Flip row under it, exposed to placed copies by one eye.

const engine = vi.hoisted(() => ({
  eventEmitter: { on() {}, off() {}, emit() {} },
  editingTemplate: false, templateRootId: null as string | null, inspectedScene: null as any,
  editorScene: null, rigs: [], animations: [], templates: [], animControllers: [],
  inputMap: { maps: [] }, sceneList: [], projectSettings: { collisionLayers: [] }, scriptAssetOf: () => undefined, scriptAssets: [],
}))
vi.mock('@cleo/app-kit/docs/DocScope', async (original) => ({ ...(await original<any>()), useDocEntry: () => null }))
vi.mock('../src/features/EngineContext', () => ({ useCleoEngine: () => engine }))
vi.mock('../src/features/AssetLibraryContext', () => ({ useAssetLibrary: () => ({ soundSamples: [], tilesets: [] }) }))

const { DeclaredSection } = await import('../src/features/properties/DeclaredSections')
const { arrangeRows, rowGroupsOf } = await import('../src/features/properties/rowGroups')
const { setExposed } = await import('../src/utils/exposedProperties')

const KEYS = ['sprite.sortingOrder', 'sprite.pivot', 'sprite.flipX', 'sprite.flipY', 'sprite.lit']

function sprite(): SpriteNode {
  return new SpriteNode('probe', new Sprite())
}

/** The card's rows as `<tr>` strings, so a row's label and controls are read together. */
function rows(node: SpriteNode, keys: readonly string[]): string[] {
  const html = renderToStaticMarkup(createElement(DeclaredSection, { node, of: SpriteNode, title: 'Appearance', bare: true, keys }))
  return html.match(/<tr[\s\S]*?<\/tr>/g) ?? []
}
const rowOf = (list: string[], label: string) => list.find(r => new RegExp(`<td[^>]*>(<[^>]+>)*${label}<`).test(r))
const eyes = (row: string | undefined) => (row?.match(/placed copy/g) ?? []).length

describe('row groups', () => {
  it('stand where their first key is, and only when every key of theirs shows', () => {
    const groups = [{ keys: ['b', 'c'], render: () => null }]
    const decls = ['a', 'b', 'c', 'd'].map(key => ({ key }))
    expect(arrangeRows(decls, groups).map(r => ('decl' in r ? r.decl.key : r.decls.map(d => d.key).join('+')))).toEqual(['a', 'b+c', 'd'])
    expect(arrangeRows(decls.filter(d => d.key !== 'c'), groups).map(r => ('decl' in r ? r.decl.key : 'group'))).toEqual(['a', 'b', 'd'])
  })

  it('have their label\'s docs row, beside the rows of their keys', () => {
    const DOCS = join(__dirname, '..', '..', '..', 'docs')
    const index = parseDocs(Object.fromEntries((readdirSync(DOCS, { recursive: true }) as string[])
      .filter(f => f.endsWith('.md'))
      .map(f => [f.replace(/\\/g, '/').replace(/\.md$/, ''), readFileSync(join(DOCS, f), 'utf-8')])))
    const missing: string[] = []
    for (const [, decl] of declaredClasses()) for (const group of rowGroupsOf(decl)) {
      if (!group.label) continue
      const card: DocFrame[] = [{ page: decl.docs, section: decl.docsSection ?? slugify(decl.title), fields: true }]
      const section = decl.sections.find(s => s.props.some(p => p.key === group.keys[0]))!
      const entry = section.title ? resolveTerm(index, card, section.title) : null
      if (!resolveTerm(index, entry ? [frameOf(index, entry)!, ...card] : card, group.label, 'field')) missing.push(`${decl.title} › ${group.label}`)
    }
    expect(missing).toEqual([])
  })

  it('are the sprite\'s pivot and its Flip row', () => {
    expect(rowGroupsOf(declarationOf(sprite(), SpriteNode)).map(g => g.keys)).toEqual([['sprite.pivot'], ['sprite.flipX', 'sprite.flipY']])
  })
})

describe('a sprite\'s Appearance card', () => {
  it('draws the pivot\'s nine points in its row, and one Flip row of two toggles under it', () => {
    const node = sprite()
    node.sprite.flipX = true
    const list = rows(node, KEYS)
    const labels = list.map(r => /<td[^>]*>(?:<[^>]+>)*([^<]*)</.exec(r)?.[1])
    expect(labels).toEqual(['Sorting order', 'Pivot', 'Flip', 'Lit'])
    expect(rowOf(list, 'Pivot')).toContain('aria-label="Pivot"')
    const flip = rowOf(list, 'Flip')!
    expect(flip).toMatch(/aria-pressed="true"[^>]*aria-label="Flip X"/)
    expect(flip).toMatch(/aria-pressed="false"[^>]*aria-label="Flip Y"/)
  })

  it('has one eye on the Flip row in a template\'s tab, open when both flips are exposed', () => {
    const node = sprite()
    Object.assign(engine, { editingTemplate: true, templateRootId: node.id, inspectedScene: { getNodeById: (id: string) => (id === node.id ? node : null) } })
    try {
      expect(eyes(rowOf(rows(node, KEYS), 'Flip'))).toBe(1)
      expect(rowOf(rows(node, KEYS), 'Flip')).toContain('Set in the template only')
      setExposed(node, 'sprite.flipX', true)
      expect(rowOf(rows(node, KEYS), 'Flip')).toContain('Set in the template only')
      setExposed(node, 'sprite.flipY', true)
      const flip = rowOf(rows(node, KEYS), 'Flip')!
      expect(eyes(flip)).toBe(1)
      expect(flip).toContain('Settable on each placed copy')
    } finally {
      Object.assign(engine, { editingTemplate: false, templateRootId: null, inspectedScene: null })
    }
  })

  it('shows a copy that may set only one flip that flip\'s own row', () => {
    const list = rows(sprite(), ['sprite.flipX'])
    expect(rowOf(list, 'Flip')).toBeUndefined()
    expect(rowOf(list, 'Flip X')).toBeDefined()
  })
})
