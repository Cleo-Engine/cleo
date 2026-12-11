import { DEFAULT_INPUT_MAP, cloneInputMap, type InputMap } from 'cleo'
import type { BundleLibraries, BundleTexture } from '../../src/utils/bundle'
import type { VfsIndex } from '../../src/utils/vfs'
import type { PackProject, PrefabDraft } from '../../src/features/prefabs/pack'

// A small project a prefab is packed from, for the prefab suites: a player template (a Character under a Collider,
// driven by a player Controller) with a script that extends a base class in another folder and names another
// template by name, a material over an image-sourced texture, and an input map with two actions of its own.

export const CC0 = { id: 'CC0-1.0', name: 'CC0 1.0 Universal', url: 'https://creativecommons.org/publicdomain/zero/1.0/', attributionRequired: false, commercialUse: true }
export const hex = (n: number) => n.toString(16).padStart(32, '0')

export const ID = {
  player: hex(1), flash: hex(2), interactable: hex(3), interactor: hex(4), mat: hex(5), tex: hex(6),
  root: hex(10), character: hex(11), controller: hex(12), useNode: hex(13), mesh: hex(14), flashRoot: hex(15),
  unused: hex(20),
}

const vars = (o: Record<string, string>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, { type: 'string', value: v, access: 'private' }]))

export function project(): PackProject {
  const playerJson = {
    id: ID.root, name: 'Player', type: 'collider', children: [
      { id: ID.character, name: 'Character', type: 'character', children: [
        { id: ID.mesh, name: 'Body', type: 'mesh', variables: vars({ __materialId: ID.mat }), children: [] },
        { id: ID.useNode, name: 'Use', type: 'node', variables: vars({ __scriptId: ID.interactor }), scriptVars: { prompt: 'Use', flash: 'Muzzle Flash' }, children: [] },
      ] },
      { id: ID.controller, name: 'Controller', type: 'controller', controlSource: 'player', controlledId: ID.character,
        moveAction: 'Move', lookAction: 'Look', jumpAction: 'Jump', sprintAction: 'Sprint', crouchAction: 'Crouch', children: [] },
    ],
  }
  const interactorSource = `import Interactable from '@/Kit/Interactable'\nexport default class Interactor extends Interactable {\n  flash: TemplateName = 'Muzzle Flash'\n  onUpdate() { if (Input.started('Interact')) this.use() }\n}\n`
  const libraries = {
    materials: [{ id: ID.mat, name: 'Skin', material: { textures: { baseColor: ID.tex } }, thumbnail: '' }],
    terrainMaterials: [],
    templates: [
      { id: ID.player, name: 'Player', nodeJson: playerJson, scripts: { [ID.useNode]: interactorSource } },
      { id: ID.flash, name: 'Muzzle Flash', nodeJson: { id: ID.flashRoot, name: 'Muzzle Flash', type: 'node', children: [] }, scripts: {} },
      { id: ID.unused, name: 'Unused', nodeJson: { id: hex(21), name: 'Unused', type: 'node', children: [] }, scripts: {} },
    ],
    models: [],
    scripts: [
      { id: ID.interactable, name: 'Interactable', baseType: 'node', source: 'export default class Interactable extends Node { use() {} }\n', variables: [], kind: 'class' },
      { id: ID.interactor, name: 'Interactor', baseType: 'node', source: interactorSource, kind: 'class',
        variables: [{ name: 'flash', type: { kind: 'name', name: 'template' }, default: 'Muzzle Flash', access: 'public', hidden: false }] },
    ],
    animationFields: [], animations: [], tilesets: [],
    images: [{ id: ID.tex, name: 'Skin Color', mime: 'image/png', width: 1, height: 1, byteSize: 4, origin: 'upload', created: 1 }],
    textures: [{ id: ID.tex, name: 'Skin Color', version: 1, source: { kind: 'image', imageId: ID.tex }, settings: {}, textureIds: [ID.tex], imageIds: [ID.tex] }],
    inputMap: withAction(cloneInputMap(DEFAULT_INPUT_MAP as InputMap), 'Gameplay', ['Crouch', 'button', 'KeyC'], ['Interact', 'button', 'KeyE']),
  } as unknown as BundleLibraries
  const vfs: VfsIndex = { version: 1, folders: ['/Kit', '/Game', '/Game/Player'], entries: [
    { path: '/Game/Player/Player.tpl', kind: 'template', assetId: ID.player },
    { path: '/Game/Player/Muzzle Flash.tpl', kind: 'template', assetId: ID.flash },
    { path: '/Game/Player/Interactor.script', kind: 'script', assetId: ID.interactor },
    { path: '/Kit/Interactable.script', kind: 'script', assetId: ID.interactable },
    { path: '/Game/Player/Skin.mat', kind: 'material', assetId: ID.mat },
    { path: '/Game/Player/Skin Color.tex', kind: 'texture', assetId: ID.tex },
    { path: '/Game/Player/Skin Color.png', kind: 'image', assetId: ID.tex },
  ] }
  const textures: BundleTexture[] = [{ id: ID.tex, mime: 'image/png', config: {}, bytes: new Uint8Array([1, 2, 3, 4]).buffer }]
  return { libraries, vfs, textures }
}

export function withAction(map: InputMap, mapName: string, ...actions: [name: string, kind: string, code: string][]): InputMap {
  const home = map.maps.find(m => m.name === mapName)!
  for (const [name, kind, code] of actions)
    home.actions.push({ name, kind: kind as any, bindings: [{ id: `b-${name}`, source: { device: 'keyboard', code } as any }] })
  return map
}

export const draft = (over: Partial<PrefabDraft> = {}): PrefabDraft => ({
  id: 'test.player', version: '1.0.0', name: 'Test Player', summary: 'A player.', category: 'player',
  author: { name: 'Cleo' }, license: CC0, folder: 'Test Player',
  entries: [{ template: 'Player', placement: 'spawn', primary: true }],
  ...over,
})

