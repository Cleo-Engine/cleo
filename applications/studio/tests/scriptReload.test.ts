import { describe, it, expect, afterEach } from 'vitest';
import { Node, Scene, registerTemplates, clearTemplates, resetScriptModules } from 'cleo';
import { applyScriptChanges, patchSceneScripts, reloadPlan, type ChangedScript } from '../src/features/playWindow/scriptReload';
import { WindowPlayController } from '../src/features/playWindow/playWindowController';
import { SCRIPT_ID_VAR } from '../src/utils/scripts';

// Hot reload from Studio: a saved script reaches the nodes linked to its asset, the templates an application spawns
// from, and the scenes an application in a window loads later. The engine half (fields kept, no second start) is
// tests/hotReload.test.ts.

const V1 = `import { Node } from 'cleo'
export default class Lamp extends Node {
  lit = 0
  version() { return 1 }
}`;
const V2 = `import { Node } from 'cleo'
export default class Lamp extends Node {
  lit = 0
  version() { return 2 }
}`;

/** A node running `source`, linked to script asset `assetId`, as a build leaves it. */
function linkedJson(id: string, name: string, assetId: string, source: string): any {
  return { id, name, type: 'node', script: source, variables: { [SCRIPT_ID_VAR]: { value: assetId, type: 'string' } }, children: [] };
}

const lamp: ChangedScript = { assetId: 'asset-lamp', path: '/Props/Lamp', source: V2, kind: 'class' };

afterEach(() => { clearTemplates(); resetScriptModules(); });

describe('hot reload from Studio', () => {
  it('reloads class scripts by their nodes, and ships every script with a path as a module', () => {
    const plan = reloadPlan([lamp, { assetId: 'asset-math', path: '/Shared/Math', source: 'export const k = 2', kind: 'module' }]);
    expect(plan.modules).toEqual({ '/Props/Lamp': V2, '/Shared/Math': 'export const k = 2' });
    expect(plan.reloads.map(r => r.path)).toEqual(['/Props/Lamp']);
    const linked = new Node('a'); linked.setVariable(SCRIPT_ID_VAR, 'asset-lamp');
    expect([plan.reloads[0].nodes(linked), plan.reloads[0].nodes(new Node('b'))]).toEqual([true, false]);
  });

  it('puts the new version on the linked nodes of a running scene and on the templates it spawns from', () => {
    registerTemplates([{ id: 'tpl-lamp', name: 'Lamp', node: linkedJson('t-root', 'Lamp', 'asset-lamp', V1) }]);
    const scene = new Scene();
    try {
      scene.parse({ textures: [], scene: { id: 'root', name: 'root', type: 'node', children: [
        linkedJson('n-lamp', 'Lamp', 'asset-lamp', V1),
        { id: 'n-other', name: 'Other', type: 'node', children: [] },
      ] } });
      scene.start();
      const placed = scene.getNodeById('n-lamp') as any;
      placed.lit = 7;
      expect(placed.version()).toBe(1);

      const result = applyScriptChanges(scene, [lamp]);
      expect(result.nodes).toBe(1);
      expect([placed.version(), placed.lit]).toEqual([2, 7]);
      const spawned = scene.instantiate('Lamp') as any;
      expect(spawned.version()).toBe(2);
    } finally { scene.dispose(); }
  });

  it('gives a scene loaded later the class scripts saved since, by link', () => {
    const tree = { id: 'root', name: 'root', type: 'node', children: [
      { ...linkedJson('a', 'A', 'asset-lamp', V1), children: [linkedJson('b', 'B', 'asset-other', 'x')] },
    ] };
    patchSceneScripts(tree, new Map([[lamp.assetId, lamp], ['asset-mod', { assetId: 'asset-mod', source: 'm', kind: 'module' }]]));
    expect(tree.children[0].script).toBe(V2);
    expect(tree.children[0].children[0].script).toBe('x');
  });

  it('Play in window sends saved scripts to the game, and nothing without a session', () => {
    const sent: any[] = [];
    const c = new WindowPlayController({
      newSessionId: () => 's1',
      openChannel: () => ({ post: m => sent.push(m), close: () => {} }),
      openWindow: () => true, closeWindow: () => {}, focusWindow: () => {},
      popupsCanBeBlocked: false,
      pack: async () => 1, dropSession: async () => {},
      holdOwnerLock: () => null, watchGameLock: () => false, onWindowEvent: () => null,
      emitLog: () => {}, notify: () => {}, log: () => {},
      now: () => 0, setTimeout: () => 0, clearTimeout: () => {},
    });
    c.reloadScripts([lamp]);
    expect(sent).toEqual([]);
    c.start(() => new Promise(() => {}), { width: 1, height: 1, title: 'Game' });
    c.reloadScripts([lamp]);
    expect(sent).toEqual([{ to: 'game', session: 's1', type: 'scripts', scripts: [lamp] }]);
    c.dispose();
  });
});
