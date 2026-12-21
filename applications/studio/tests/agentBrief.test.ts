import { describe, expect, it } from 'vitest'
import { projectBrief } from '../src/features/agentBridge/brief'

// editor_status {brief: true} (agentBridge/brief.ts): the whole project in one answer, so an agent new to it reads one
// call instead of touring every asset.

const host = () => ({
  engine: {
    instance: null,
    sceneList: [
      { id: 's1', name: 'Level 1', refs: { scriptIds: ['p1'], templateIds: ['t1'] } },
      { id: 's2', name: 'Menu', dimension: '2D', refs: { scriptIds: [], templateIds: [] } },
    ],
    mainSceneId: 's2',
    openSceneId: 's1',
    scriptPaths: new Map([['p1', '/Characters/Player/Scripts/Player.script']]),
    scriptAssets: [
      {
        id: 'p1', name: 'Player', baseType: 'character', kind: 'class',
        source: "export default class P extends CharacterNode { @onAction('Jump') jump() {} onUpdate() {} @eventDispatch('Shot') s() {} }",
        variables: [{ name: 'speed', default: 5, hidden: false }, { name: '_state', default: 0, hidden: true }],
      },
      { id: 'm1', name: 'Math', baseType: 'node', kind: 'module', source: 'export const tau = 6.28', variables: [] },
    ],
    templates: [
      { id: 't1', name: 'Goblin', nodeJson: { type: 'collider' } },
      { id: 't2', name: 'Goblin Chief', nodeJson: { type: 'collider' }, variant: { baseTemplateId: 't1', diff: {} } },
    ],
    inputMap: { maps: [{ name: 'Gameplay', enabled: true, actions: [{ name: 'Jump', kind: 'button', bindings: [{ source: { device: 'key', code: 'Space' } }] }] }] },
    projectSettings: { collisionLayers: ['Default', '', 'Player', ''], autoloads: ['t1'] },
  },
})

describe('the project brief', () => {
  it('lists the scenes, each script with what it plays and where it is used, the templates, actions, layers and autoloads', async () => {
    const text = await projectBrief(host as any)
    expect(text).toMatch(/^Scenes \(2\): Level 1 \[open\], Menu \[main\] 2D\./)
    expect(text).toMatch(/@\/Characters\/Player\/Scripts\/Player \[character\] · fields speed=5 · onUpdate · actions Jump · sends Shot/)
    expect(text).toMatch(/sends Shot · used in Level 1/, 'the saved references count when the open scene is not live')
    expect(text).not.toMatch(/_state/)
    expect(text).toMatch(/Modules \(1, imported by scripts\): Math/)
    expect(text).toMatch(/Goblin \[collider\] · variants Goblin Chief · in Level 1/)
    expect(text).toMatch(/Gameplay: Jump \(button: Space\)/)
    expect(text).toMatch(/Collision layers: 0 Default, 2 Player\./)
    expect(text).toMatch(/Autoloads \(made in every scene\): Goblin\./)
  })
})
