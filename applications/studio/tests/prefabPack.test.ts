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

  it('takes a script whose line endings alone changed (a Windows checkout) as untouched, and updates it', () => {
    const target = targetAfter(planPrefabInstall([packed()], emptyTarget()))
    const mine = target.libraries.scripts!.find(x => x.id === ID.interactor)!
    mine.source = mine.source.replace(/\n/g, '\r\n')
    const p = project()
    const s = p.libraries.scripts.find(x => x.id === ID.interactor)!
    s.source = s.source.replace('onUpdate()', 'onUpdate(): void')
    const plan = planPrefabInstall([buildPrefabPack(p, draft({ version: '1.1.0' }))], target)
    expect(plan.kept).toEqual([])
    expect(plan.assets.map(a => `${a.op}:${a.kind}:${a.record.id}`)).toEqual([`update:script:${ID.interactor}`])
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

  // A prefab built on a kit that plays more clips on the kit's skeleton (a motion-matching player on a kit's mannequin).
  const KIT = { rig: hex(80), kitAnim: hex(81), ownAnim: hex(82) }
  const kitStamp = (key: string, path: string) => ({ id: 'cleo.core', name: 'Core', version: '1.2.0', key, path, hash: 'h', installed: 'h' })
  const onKitSkeleton = () => {
    const p = project()
    ;(p.libraries.scripts.find(s => s.id === ID.interactable) as any).prefab = kitStamp('k-interactable', '/Prefabs/Core/Interactable.script')
    ;(p.libraries as any).rigs = [{ id: KIT.rig, name: 'Mannequin', animationIds: [KIT.kitAnim, KIT.ownAnim], prefab: kitStamp('k-rig', '/Prefabs/Core/Mannequin.rig') }]
    ;(p.libraries as any).animations = [
      { id: KIT.kitAnim, name: 'Jump', rigId: KIT.rig, clips: [], prefab: kitStamp('k-jump', '/Prefabs/Core/Jump.anim') },
      { id: KIT.ownAnim, name: 'Walk', rigId: KIT.rig, clips: [] },
    ]
    p.vfs.entries.push(
      { path: '/Kit/Mannequin.rig', kind: 'rig', assetId: KIT.rig },
      { path: '/Kit/Jump.anim', kind: 'animation', assetId: KIT.kitAnim },
      { path: '/Game/Player/Walk.anim', kind: 'animation', assetId: KIT.ownAnim },
    )
    return p
  }

  it('carries the clips it links to a kit\'s skeleton, and names the link', () => {
    const { manifest, errors } = buildPrefabPack(onKitSkeleton(), draft())
    expect(errors).toEqual([])
    expect(manifest.rigLinks).toEqual([{ prefab: 'cleo.core', rig: 'k-rig', animations: [KIT.ownAnim] }])
    expect(manifest.contents.some(c => c.kind === 'animation' && c.key === KIT.ownAnim)).toBe(true)
    expect(manifest.contents.some(c => c.key === KIT.kitAnim || c.key === KIT.rig)).toBe(false)
    expect(validatePrefabManifest({ ...manifest, rigLinks: [{ prefab: 'cleo.core', rig: 'k-rig', animations: ['nope'] }] })
      .some(e => /does not carry/.test(e))).toBe(true)
  })

  it('links its clips to the kit\'s skeleton on install, and a kit update keeps them', () => {
    const pack = buildPrefabPack(onKitSkeleton(), draft())
    const rig = { id: hex(90), name: 'Mannequin', animationIds: [hex(91)], prefab: { ...kitStamp('k-rig', '/Prefabs/Core/Mannequin.rig') } } as any
    rig.prefab.installed = contentHash('rig', rig)
    const target = emptyTarget({
      libraries: {
        templates: [], materials: [],
        scripts: [{ id: hex(77), name: 'Interactable', baseType: 'node', source: 'export default class Interactable extends Node {}', variables: [], prefab: kitStamp('k-interactable', '/Prefabs/Core/Interactable.script') } as any],
        rigs: [rig], animations: [{ id: hex(91), name: 'Jump', rigId: hex(90), clips: [], prefab: kitStamp('k-jump', '/Prefabs/Core/Jump.anim') } as any],
      },
      vfs: { version: 1, folders: ['/Prefabs/Core'], entries: [
        { path: '/Prefabs/Core/Interactable.script', kind: 'script', assetId: hex(77) },
        { path: '/Prefabs/Core/Mannequin.rig', kind: 'rig', assetId: hex(90) },
        { path: '/Prefabs/Core/Jump.anim', kind: 'animation', assetId: hex(91) },
      ] },
    })
    const plan = planPrefabInstall([pack], target)
    const walk = plannedIdOf(plan, 'test.player', KIT.ownAnim, 'animation')!
    const linked = plan.assets.find(a => a.kind === 'rig')!
    expect(linked.op).toBe('update')
    expect(linked.path).toBe('/Prefabs/Core/Mannequin.rig')
    expect(linked.record.animationIds).toEqual([hex(91), walk])
    // After the clip it names; and it still reads as the kit's own, unedited, so the kit's next update replaces it.
    expect(plan.assets.indexOf(linked)).toBeGreaterThan(plan.assets.findIndex(a => a.record.id === walk))
    expect(linked.record.prefab.installed).toBe(contentHash('rig', linked.record))

    // The kit's next version: its skeleton plays Jump only. The update keeps the clip the player linked.
    const kitProject = onKitSkeleton()
    ;(kitProject.libraries as any).rigs = [{ id: 'k-rig', name: 'Mannequin', animationIds: ['k-jump'], skin: { v: 2 } }]
    ;(kitProject.libraries as any).animations = [{ id: 'k-jump', name: 'Jump', rigId: 'k-rig', clips: [] }]
    kitProject.vfs.entries.push({ path: '/Kit/Core.rig', kind: 'rig', assetId: 'k-rig' }, { path: '/Kit/Core Jump.anim', kind: 'animation', assetId: 'k-jump' })
    ;(kitProject.libraries.scripts.find(s => s.id === ID.interactable) as any).prefab = undefined
    const kit = buildPrefabPack(kitProject, draft({ id: 'cleo.core', name: 'Core', version: '1.3.0', folder: 'Core', include: ['/Kit'] }))
    const after = { ...target, libraries: { ...target.libraries } } as InstallTarget
    const added = new Map(plan.assets.map(a => [`${a.kind}:${a.record.id}`, a.record]))
    for (const [lib, kind] of [['rigs', 'rig'], ['animations', 'animation']] as const) {
      const have = ((target.libraries as any)[lib] ?? []).map((r: any) => added.get(`${kind}:${r.id}`) ?? r)
      for (const a of plan.assets) if (a.kind === kind && a.op === 'add') have.push(a.record)
      ;(after.libraries as any)[lib] = have
    }
    const update = planPrefabInstall([kit], after)
    const rigAfter = update.assets.find(a => a.kind === 'rig' && a.record.id === hex(90))!
    expect(rigAfter.op).toBe('update')
    expect(rigAfter.record.skin).toEqual({ v: 2 })
    expect(rigAfter.record.animationIds).toEqual([hex(91), walk])
  })

  it('carries the posture a kit\'s skeleton gives clips from its own source skeleton, and installs it', () => {
    const p = onKitSkeleton()
    ;(p.libraries as any).rigs.push({ id: hex(85), name: 'Performer', animationIds: [] })
    ;(p.libraries as any).animations.find((a: any) => a.id === KIT.ownAnim).rigId = hex(85)
    ;(p.libraries as any).poseAssets = [{ id: hex(86), name: 'Upright', rigId: KIT.rig, poses: [{ id: 'up', name: 'Up', bones: [] }] }]
    ;(p.libraries as any).rigs[0].retargetPostures = { [hex(85)]: { assetId: hex(86), poseId: 'up' } }
    p.vfs.entries.push({ path: '/Game/Player/Performer.rig', kind: 'rig', assetId: hex(85) }, { path: '/Game/Player/Upright.pose', kind: 'pose', assetId: hex(86) })
    const pack = buildPrefabPack(p, draft())
    expect(pack.errors).toEqual([])
    expect(pack.manifest.rigLinks).toEqual([{ prefab: 'cleo.core', rig: 'k-rig', animations: [KIT.ownAnim], postures: { [hex(85)]: { pose: hex(86), poseId: 'up' } } }])
    expect(pack.manifest.contents.some(c => c.kind === 'pose' && c.key === hex(86))).toBe(true)
    expect(pack.manifest.contents.some(c => c.kind === 'rig' && c.key === hex(85))).toBe(true)

    const rig = { id: hex(90), name: 'Mannequin', animationIds: [hex(91)], prefab: { ...kitStamp('k-rig', '/Prefabs/Core/Mannequin.rig') } } as any
    rig.prefab.installed = contentHash('rig', rig)
    const target = emptyTarget({
      libraries: {
        templates: [], materials: [],
        scripts: [{ id: hex(77), name: 'Interactable', baseType: 'node', source: 'export default class Interactable extends Node {}', variables: [], prefab: kitStamp('k-interactable', '/Prefabs/Core/Interactable.script') } as any],
        rigs: [rig], animations: [{ id: hex(91), name: 'Jump', rigId: hex(90), clips: [], prefab: kitStamp('k-jump', '/Prefabs/Core/Jump.anim') } as any],
      },
      vfs: { version: 1, folders: ['/Prefabs/Core'], entries: [
        { path: '/Prefabs/Core/Interactable.script', kind: 'script', assetId: hex(77) },
        { path: '/Prefabs/Core/Mannequin.rig', kind: 'rig', assetId: hex(90) },
        { path: '/Prefabs/Core/Jump.anim', kind: 'animation', assetId: hex(91) },
      ] },
    })
    const plan = planPrefabInstall([pack], target)
    const linked = plan.assets.find(a => a.kind === 'rig' && a.record.id === hex(90))!
    const source = plannedIdOf(plan, 'test.player', hex(85), 'rig')!, pose = plannedIdOf(plan, 'test.player', hex(86), 'pose')!
    expect(linked.record.retargetPostures).toEqual({ [source]: { assetId: pose, poseId: 'up' } })
    // Still the kit's own, unedited: its next update replaces it.
    expect(linked.record.prefab.installed).toBe(contentHash('rig', linked.record))
  })

  it('updates a kit\'s skeleton the project linked its own clips to, keeping them, and keeps one it edited', () => {
    // The kit's next version, its skeleton playing Jump only (as in the test above).
    const kitProject = onKitSkeleton()
    ;(kitProject.libraries as any).rigs = [{ id: 'k-rig', name: 'Mannequin', animationIds: ['k-jump'], skin: { v: 2 } }]
    ;(kitProject.libraries as any).animations = [{ id: 'k-jump', name: 'Jump', rigId: 'k-rig', clips: [] }]
    kitProject.vfs.entries.push({ path: '/Kit/Core.rig', kind: 'rig', assetId: 'k-rig' }, { path: '/Kit/Core Jump.anim', kind: 'animation', assetId: 'k-jump' })
    ;(kitProject.libraries.scripts.find(s => s.id === ID.interactable) as any).prefab = undefined
    const kit = buildPrefabPack(kitProject, draft({ id: 'cleo.core', name: 'Core', version: '1.3.0', folder: 'Core', include: ['/Kit'] }))

    // A project with the kit installed, which then linked a clip of its own to the kit's skeleton by hand.
    const targetWith = (edit?: (rig: any) => void) => {
      const rig = { id: hex(90), name: 'Mannequin', animationIds: [hex(91)], prefab: { ...kitStamp('k-rig', '/Prefabs/Core/Mannequin.rig') } } as any
      rig.prefab.installed = contentHash('rig', rig)
      rig.animationIds = [hex(91), hex(92)]
      rig.retargetPostures = { [hex(95)]: { assetId: hex(96), poseId: 'up' } }
      edit?.(rig)
      return emptyTarget({
        libraries: {
          templates: [], materials: [], scripts: [],
          rigs: [rig, { id: hex(95), name: 'Performer', animationIds: [] } as any], animations: [
            { id: hex(91), name: 'Jump', rigId: hex(90), clips: [], prefab: kitStamp('k-jump', '/Prefabs/Core/Jump.anim') } as any,
            { id: hex(92), name: 'Walk', rigId: hex(95), clips: [] } as any,
          ],
        },
        vfs: { version: 1, folders: ['/Prefabs/Core', '/Game'], entries: [
          { path: '/Prefabs/Core/Mannequin.rig', kind: 'rig', assetId: hex(90) },
          { path: '/Prefabs/Core/Jump.anim', kind: 'animation', assetId: hex(91) },
          { path: '/Game/Walk.anim', kind: 'animation', assetId: hex(92) },
        ] },
      })
    }
    const linked = planPrefabInstall([kit], targetWith())
    const rig = linked.assets.find(a => a.kind === 'rig' && a.record.id === hex(90))!
    expect(rig.op).toBe('update')
    expect(rig.record.skin).toEqual({ v: 2 })
    expect(rig.record.animationIds).toEqual([hex(91), hex(92)])
    expect(rig.record.retargetPostures).toEqual({ [hex(95)]: { assetId: hex(96), poseId: 'up' } })
    expect(rig.record.prefab.installed).toBe(contentHash('rig', rig.record))
    expect(linked.kept.some(k => k.kind === 'rig')).toBe(false)

    // A skeleton the project changed (not only linked to) is still its own.
    const edited = planPrefabInstall([kit], targetWith(r => { r.skin = { mine: true } }))
    expect(edited.assets.some(a => a.kind === 'rig' && a.record.id === hex(90))).toBe(false)
    expect(edited.kept.filter(k => k.kind === 'rig').map(k => k.id)).toEqual([hex(90)])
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
