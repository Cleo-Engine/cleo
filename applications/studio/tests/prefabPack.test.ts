import { describe, it, expect } from 'vitest'
import { DEFAULT_INPUT_MAP, cloneInputMap, type InputMap } from 'cleo'
import { buildPrefabPack, contentHash, prefabClosure, actionsInSource, inputActionsOf } from '../src/features/prefabs/pack'
import { ID, draft, hex, project, withAction } from './support/prefabFixture'
import { planPrefabInstall, mergeInputActions, plannedIdOf, renameTemplateDefaults, type InstallTarget } from '../src/features/prefabs/installPlan'
import { compareVersions, satisfiesRange, validatePrefabManifest, primaryEntry } from '../src/features/prefabs/manifest'

// The packer and the install plan: what a prefab carries out of the project it was made in, and what installing it
// does to another. Plain records only; the live apply is tested apart.

describe('prefab manifest', () => {
  it('compares versions and ranges as npm does', () => {
    expect(compareVersions('1.2.0', '1.10.0')).toBeLessThan(0)
    expect(satisfiesRange('1.4.2', '^1.2.0')).toBe(true)
    expect(satisfiesRange('2.0.0', '^1.2.0')).toBe(false)
    expect(satisfiesRange('0.2.5', '^0.2.1')).toBe(true)
    expect(satisfiesRange('0.3.0', '^0.2.1')).toBe(false)
    expect(satisfiesRange('1.2.9', '~1.2.0')).toBe(true)
    expect(satisfiesRange('1.3.0', '~1.2.0')).toBe(false)
    expect(satisfiesRange('3.0.0', '>=1.0.0')).toBe(true)
    expect(satisfiesRange('1.0.0', '1.0.0')).toBe(true)
    expect(satisfiesRange('1.0.1', '1.0.0')).toBe(false)
    expect(satisfiesRange('9.9.9', '*')).toBe(true)
  })

  it('refuses a manifest from a newer format, and says what is wrong with a broken one', () => {
    expect(validatePrefabManifest({ format: 2 })[0]).toMatch(/newer Studio/)
    const errors = validatePrefabManifest({ format: 1, id: 'Bad Id', version: 'one', contents: [], entries: [] })
    expect(errors.some(e => /lower-case/.test(e))).toBe(true)
    expect(errors.some(e => /version/.test(e))).toBe(true)
    expect(errors.some(e => /nothing to place/.test(e))).toBe(true)
  })
})

describe('prefab closure', () => {
  it('follows references, imports, template names and actions, and leaves the rest out', () => {
    const c = prefabClosure(project(), [ID.player], 'test.player')
    const keys = c.own.map(a => `${a.kind}:${a.id}`)
    expect(keys).toEqual(expect.arrayContaining([
      `template:${ID.player}`, `material:${ID.mat}`, `texture:${ID.tex}`, `image:${ID.tex}`,
      `script:${ID.interactor}`, `script:${ID.interactable}`, `template:${ID.flash}`,
    ]))
    expect(keys).not.toContain(`template:${ID.unused}`)
    expect([...c.actions].sort()).toEqual(['Crouch', 'Interact', 'Jump', 'Look', 'Move', 'Sprint'])
    expect(c.nodeTypes.has('character')).toBe(true)
    expect(c.missing).toEqual([])
  })

  it('reads the actions a script names in code', () => {
    expect(actionsInSource(`@onAction('Fire') fire() {}\nif (Input.pressed("Aim")) {}\nInput.vector('Move')`).sort()).toEqual(['Aim', 'Fire', 'Move'])
  })

  it('stops at a kit: its assets are a requirement, not part of the pack', () => {
    const p = project()
    const kitScript = p.libraries.scripts.find(s => s.id === ID.interactable) as any
    kitScript.prefab = { id: 'cleo.core', name: 'Core', version: '1.2.0', key: 'k-interactable', path: '/Prefabs/Core/Interactable.script', hash: 'h', installed: 'h' }
    const c = prefabClosure(p, [ID.player], 'test.player')
    expect(c.own.some(a => a.id === ID.interactable)).toBe(false)
    expect(c.requires.get('cleo.core')).toEqual({ version: '1.2.0', name: 'Core' })
  })

  it('groups the actions by their map, in the map\'s order', () => {
    const map = project().libraries.inputMap!
    const { maps, unknown } = inputActionsOf(map, ['Interact', 'Gameplay/Move', 'Nope'])
    expect(maps).toEqual([{ map: 'Gameplay', actions: [expect.objectContaining({ name: 'Move' }), expect.objectContaining({ name: 'Interact' })] }])
    expect(unknown).toEqual(['Nope'])
  })
})

describe('prefab pack', () => {
  it('re-roots the prefab under /Prefabs/<folder> and rewrites the imports to match', () => {
    const { manifest, bundle, errors } = buildPrefabPack(project(), draft(), { createdAt: 0 })
    expect(errors).toEqual([])
    expect(manifest.folder).toBe('Test Player')
    const paths = bundle.vfs.entries.map(e => e.path)
    expect(paths).toContain('/Prefabs/Test Player/Game/Player/Player.tpl')
    expect(paths).toContain('/Prefabs/Test Player/Kit/Interactable.script')
    const interactor = bundle.libraries.scripts.find(s => s.id === ID.interactor)!
    expect(interactor.source).toContain(`from '@/Prefabs/Test Player/Kit/Interactable'`)
    const player = bundle.libraries.templates.find(t => t.id === ID.player)!
    expect(player.scripts[ID.useNode]).toContain(`from '@/Prefabs/Test Player/Kit/Interactable'`)
    expect(manifest.contents.find(c => c.key === ID.player)!.path).toBe('/Game/Player/Player.tpl')
    expect(bundle.textures.map(t => t.id)).toEqual([ID.tex])
    expect(manifest.input?.[0].actions.map(a => a.name)).toEqual(['Move', 'Look', 'Jump', 'Sprint', 'Crouch', 'Interact'])
    expect(primaryEntry(manifest)?.key).toBe(ID.player)
    expect(bundle.manifest.kind).toBe('assetpack')
  })

  it('will not let a Player Spawn place a template that is no player', () => {
    const { errors } = buildPrefabPack(project(), draft({ entries: [{ template: 'Muzzle Flash', placement: 'spawn' }] }))
    expect(errors.some(e => /no player/.test(e))).toBe(true)
  })

  it('names a kit\'s assets by their key and their canonical path', () => {
    const p = project()
    const kitScript = p.libraries.scripts.find(s => s.id === ID.interactable) as any
    kitScript.prefab = { id: 'cleo.core', name: 'Core', version: '1.2.0', key: 'k-interactable', path: '/Prefabs/Core/Interactable.script', hash: 'h', installed: 'h' }
    const { manifest, bundle } = buildPrefabPack(p, draft())
    expect(manifest.requires).toEqual([{ id: 'cleo.core', range: '^1.2.0', name: 'Core' }])
    expect(bundle.libraries.scripts.map(s => s.id)).not.toContain(ID.interactable)
    expect(bundle.libraries.scripts.find(s => s.id === ID.interactor)!.source).toContain(`from '@/Prefabs/Core/Interactable'`)
    // The own assets now share /Game/Player, which becomes the prefab's folder.
    expect(bundle.vfs.entries.map(e => e.path)).toContain('/Prefabs/Test Player/Player.tpl')
  })

  it('offers a kit\'s template beside its own by the key it has in the kit', () => {
    const p = project()
    const flash = p.libraries.templates.find(t => t.id === ID.flash) as any
    flash.prefab = { id: 'cleo.core', name: 'Core', version: '1.2.0', key: 'k-flash', path: '/Prefabs/Core/Muzzle Flash.tpl', hash: 'h', installed: 'h' }
    const { manifest, errors } = buildPrefabPack(p, draft({ companions: [{ template: 'Muzzle Flash', placement: 'copy', why: 'Flashes.' }] }))
    expect(errors).toEqual([])
    expect(manifest.companions).toEqual([{ key: 'k-flash', from: 'cleo.core', label: 'Muzzle Flash', placement: 'copy', why: 'Flashes.' }])
    expect(manifest.contents.some(c => c.key === 'k-flash')).toBe(false)
    expect(validatePrefabManifest(manifest)).toEqual([])
    // A template from a prefab it does not build on is refused.
    const stray = { ...manifest, companions: [{ ...manifest.companions![0], from: 'cleo.other' }] }
    expect(validatePrefabManifest(stray).some(e => /does not build on/.test(e))).toBe(true)
  })
})

const emptyTarget = (over: Partial<InstallTarget> = {}): InstallTarget => ({
  libraries: { templates: [], scripts: [], materials: [] }, vfs: { version: 1, folders: [], entries: [] }, inputMap: null, ...over,
})

describe('prefab install plan', () => {
  const packed = () => {
    const { manifest, bundle } = buildPrefabPack(project(), draft())
    return { manifest, bundle }
  }

  it('adds everything under /Prefabs/<folder>, stamped, with the actions the project lacks', () => {
    const plan = planPrefabInstall([packed()], emptyTarget(), { now: 5 })
    expect(plan.packs).toEqual([{ id: 'test.player', name: 'Test Player', version: '1.0.0', status: 'install', root: '/Prefabs/Test Player' }])
    expect(plan.assets.every(a => a.op === 'add' && a.path.startsWith('/Prefabs/Test Player/'))).toBe(true)
    expect(plan.assets.every(a => a.record.prefab?.id === 'test.player' && a.record.prefab.installed)).toBe(true)
    // Bytes before what samples them, base classes before what extends them, templates last.
    const order = plan.assets.map(a => `${a.kind}:${a.record.id}`)
    expect(order.indexOf(`image:${ID.tex}`)).toBeLessThan(order.indexOf(`material:${ID.mat}`))
    expect(order.indexOf(`script:${ID.interactable}`)).toBeLessThan(order.indexOf(`script:${ID.interactor}`))
    expect(order.indexOf(`script:${ID.interactor}`)).toBeLessThan(order.indexOf(`template:${ID.player}`))
    expect(plan.textures.map(t => t.id)).toEqual([ID.tex])
    expect(plan.inputAdded).toEqual(['Gameplay/Crouch', 'Gameplay/Interact'])
    expect(plannedIdOf(plan, 'test.player', ID.player)).toBe(ID.player)
  })

  it('installs a second time as nothing', () => {
    const pack = packed()
    const first = planPrefabInstall([pack], emptyTarget())
    const target = targetAfter(first)
    const again = planPrefabInstall([pack], target)
    expect(again.packs[0].status).toBe('current')
    expect(again.assets).toEqual([])
    expect(again.textures).toEqual([])
  })

  it('updates untouched assets and keeps edited ones', () => {
    const v1 = packed()
    const target = targetAfter(planPrefabInstall([v1], emptyTarget()))
    // The user edits the Muzzle Flash template.
    const flash = target.libraries.templates!.find(t => t.id === ID.flash)!
    flash.nodeJson.name = 'Edited'
    // Version 2 changes both the flash and the interactor script.
    const p = project()
    p.libraries.templates.find(t => t.id === ID.flash)!.nodeJson.children.push({ id: hex(30), name: 'Light', type: 'light', children: [] })
    const s = p.libraries.scripts.find(x => x.id === ID.interactor)!
    s.source = s.source.replace('onUpdate()', 'onUpdate(): void')
    const v2 = buildPrefabPack(p, draft({ version: '1.1.0' }))
    const plan = planPrefabInstall([v2], target)
    expect(plan.packs[0]).toMatchObject({ status: 'update', previous: '1.0.0' })
    expect(plan.assets.map(a => `${a.op}:${a.kind}:${a.record.id}`)).toEqual([`update:script:${ID.interactor}`])
    expect(plan.kept).toEqual([{ kind: 'template', id: ID.flash, name: 'Muzzle Flash', prefab: 'Test Player' }])
  })

  it('takes a new version over an edit that already is what it has', () => {
    const target = targetAfter(planPrefabInstall([packed()], emptyTarget()))
    // The fix is made in the project first, and then the same fix ships as 1.1.0.
    const fix = (src: string) => src.replace('onUpdate()', 'onUpdate(): void')
    const mine = target.libraries.scripts!.find(x => x.id === ID.interactor)!
    mine.source = fix(mine.source)
    const p = project()
    const s = p.libraries.scripts.find(x => x.id === ID.interactor)!
    s.source = fix(s.source)
    const plan = planPrefabInstall([buildPrefabPack(p, draft({ version: '1.1.0' }))], target)
    expect(plan.kept).toEqual([])
    expect(plan.assets.map(a => `${a.op}:${a.kind}:${a.record.id}`)).toEqual([`update:script:${ID.interactor}`])
  })

  it('moves the whole prefab when its folder holds someone else\'s file, and its imports follow', () => {
    const target = emptyTarget({
      libraries: { templates: [], scripts: [{ id: hex(99), name: 'Interactable', baseType: 'node', source: '', variables: [] } as any], materials: [] },
      vfs: { version: 1, folders: ['/Prefabs', '/Prefabs/Test Player', '/Prefabs/Test Player/Kit'], entries: [
        { path: '/Prefabs/Test Player/Kit/Interactable.script', kind: 'script', assetId: hex(99) },
      ] },
    })
    const plan = planPrefabInstall([packed()], target)
    expect(plan.packs[0].root).toBe('/Prefabs/Test Player (2)')
    const interactor = plan.assets.find(a => a.record.id === ID.interactor)!
    expect(interactor.path).toBe('/Prefabs/Test Player (2)/Game/Player/Interactor.script')
    expect(interactor.record.source).toContain(`from '@/Prefabs/Test Player (2)/Kit/Interactable'`)
  })

  it('gives an asset whose id is someone else\'s an id of its own, and renames a template whose name is taken', () => {
    const target = emptyTarget({
      libraries: {
        templates: [{ id: ID.flash, name: 'Muzzle Flash', nodeJson: { id: hex(40), name: 'Mine', type: 'node', children: [] }, scripts: {} } as any],
        scripts: [], materials: [],
      },
    })
    const plan = planPrefabInstall([packed()], target)
    const flashId = plannedIdOf(plan, 'test.player', ID.flash)!
    expect(flashId).not.toBe(ID.flash)
    const flash = plan.assets.find(a => a.record.id === flashId)!
    expect(flash.record.name).toBe('Muzzle Flash (Test Player)')
    expect(flash.record.nodeJson.id).not.toBe(ID.flashRoot)
    const player = plan.assets.find(a => a.record.id === ID.player)!
    const use = player.record.nodeJson.children[0].children[1]
    expect(use.scriptVars.flash).toBe('Muzzle Flash (Test Player)')
    expect(plan.assets.find(a => a.record.id === ID.interactor)!.record.source).toContain(`flash: TemplateName = 'Muzzle Flash (Test Player)'`)
    expect(plan.renamed).toEqual([{ from: 'Muzzle Flash', to: 'Muzzle Flash (Test Player)', prefab: 'Test Player' }])
  })

  it('installs a prefab onto a kit already in the project, wherever that kit\'s files went', () => {
    const p = project()
    const kitScript = p.libraries.scripts.find(s => s.id === ID.interactable) as any
    kitScript.prefab = { id: 'cleo.core', name: 'Core', version: '1.2.0', key: 'k-interactable', path: '/Prefabs/Core/Interactable.script', hash: 'h', installed: 'h' }
    const pack = buildPrefabPack(p, draft())
    // The target has the kit, moved by its owner to /Shared, on an id of its own.
    const target = emptyTarget({
      libraries: { templates: [], materials: [], scripts: [{ id: hex(77), name: 'Interactable', baseType: 'node', source: 'export default class Interactable extends Node {}', variables: [],
        prefab: { id: 'cleo.core', name: 'Core', version: '1.3.0', key: 'k-interactable', path: '/Prefabs/Core/Interactable.script', hash: 'h', installed: 'h' } } as any] },
      vfs: { version: 1, folders: ['/Shared'], entries: [{ path: '/Shared/Interactable.script', kind: 'script', assetId: hex(77) }] },
    })
    const plan = planPrefabInstall([pack], target)
    expect(plan.assets.find(a => a.record.id === ID.interactor)!.record.source).toContain(`from '@/Shared/Interactable'`)
    expect(() => planPrefabInstall([pack], emptyTarget())).toThrow(/needs Core/)
  })

  it('merges input actions without touching the project\'s own', () => {
    const mine = withAction(cloneInputMap(DEFAULT_INPUT_MAP as InputMap), 'Gameplay', ['Crouch', 'axis', 'KeyX'])
    const { next, added, conflicts, warnings } = mergeInputActions(mine, [{ map: 'Gameplay', actions: [
      { name: 'Crouch', kind: 'button', bindings: [] },
      { name: 'Reload', kind: 'button', bindings: [{ id: 'r', source: { device: 'key', code: 'KeyX' } as any }] },
    ] }, { map: 'Menus', actions: [{ name: 'Open', kind: 'button', bindings: [] }] }])
    expect(added).toEqual(['Gameplay/Reload', 'Menus/Open'])
    expect(conflicts).toEqual(['Gameplay/Crouch'])
    expect(warnings[0]).toMatch(/Reload shares a key or button with Crouch/)
    expect(next!.maps.find(m => m.name === 'Gameplay')!.actions.find(a => a.name === 'Crouch')!.kind).toBe('axis')
    expect(next!.maps.map(m => m.name)).toContain('Menus')
    expect(mergeInputActions(null, []).next).toBeNull()
  })

  it('renames template names in a script\'s defaults only on TemplateName lines', () => {
    const src = `a: TemplateName = 'Flash'\nb: string = 'Flash'\nc: TemplateName[] = ['Flash', "Other"]`
    expect(renameTemplateDefaults(src, new Map([['Flash', 'Flash (P)']]))).toBe(`a: TemplateName = 'Flash (P)'\nb: string = 'Flash'\nc: TemplateName[] = ['Flash (P)', "Other"]`)
  })

  it('hashes what installing writes, not where it came from', () => {
    const rec = { id: 'x', name: 'X', nodeJson: { a: 1 }, prefab: { id: 'p' } as any, provenance: { sourceId: 's' } as any }
    expect(contentHash('template', rec)).toBe(contentHash('template', { id: 'x', name: 'X', nodeJson: { a: 1 } }))
  })
})

/** The project once `plan` is applied: its records and folder index, as the live apply would leave them. */
function targetAfter(plan: ReturnType<typeof planPrefabInstall>): InstallTarget {
  const libraries: any = { templates: [], scripts: [], materials: [], images: [], textures: [] }
  const LIB: Record<string, string> = { template: 'templates', script: 'scripts', material: 'materials', image: 'images', texture: 'textures' }
  for (const a of plan.assets) (libraries[LIB[a.kind]] ??= []).push(structuredClone(a.record))
  return {
    libraries,
    vfs: { version: 1, folders: [...plan.folders], entries: plan.assets.map(a => ({ path: a.path, kind: a.kind, assetId: a.record.id })) },
    inputMap: plan.inputMap,
    textures: new Map(plan.textures.map(t => [t.id, { size: t.bytes.byteLength, mime: t.mime }])),
  }
}
