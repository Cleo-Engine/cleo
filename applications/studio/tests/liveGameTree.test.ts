import { describe, it, expect, afterEach } from 'vitest';
import { Node, Scene, resetScriptModules } from 'cleo';
import { snapshotTree, describeNode, applyLiveEdit, liveValue } from '../src/features/playWindow/liveTree';
import { liveRows } from '../src/features/playWindow/liveRows';
import { withEdit } from '../src/features/playWindow/liveGame';
import { WindowPlayController, type WindowPlayEnv } from '../src/features/playWindow/playWindowController';
import type { LiveTreeNode, PlayMessage } from '../src/features/playWindow/protocol';

// Studio's Application tree: the scene tree and inspector of an application running in a window. The application side
// reads its scene into plain data and takes edits back (liveTree.ts); Studio draws the rows (liveRows.ts) and talks to
// the application through the play window's controller.

const GUARD = `import { Node } from 'cleo'
export default class Guard extends Node {
  speed = 2
  alert = false
  callsign = 'G1'
  home = [1, 2, 3]
  target: Node | null = null
  log: string[] = []
}`;

function guardScene(): Scene {
  const scene = new Scene();
  scene.parse({ textures: [], scene: { id: 'root', name: 'root', type: 'node', children: [
    { id: 'g', name: 'Guard', type: 'node', script: GUARD, children: [{ id: 'hat', name: 'Hat', type: 'node', children: [] }] },
    { id: 'sleeper', name: 'Sleeper', type: 'node', spawnOnStart: false, children: [] },
  ] } });
  scene.start();
  return scene;
}

afterEach(() => resetScriptModules());

describe('the Game tree, game side', () => {
  it('lists the scene depth first, with what each row shows', () => {
    const scene = guardScene();
    try {
      (scene.getNodeById('hat') as Node).visible = false;
      const tree = snapshotTree(scene, 'Keep');
      expect(tree.scene).toBe('Keep');
      expect(tree.total).toBe(4);
      expect(tree.nodes.map(n => [n.name, n.depth, n.children])).toEqual([['root', 0, 2], ['Guard', 1, 1], ['Hat', 2, 0], ['Sleeper', 1, 0]]);
      expect(tree.nodes[1].script).toBe('Guard');
      expect(tree.nodes[2].hidden).toBe(true);
      expect(tree.nodes[3].dormant).toBe(true);
      expect(snapshotTree(scene, 'Keep', 2)).toMatchObject({ total: 4, nodes: [{ name: 'root' }, { name: 'Guard' }] });
    } finally { scene.dispose(); }
  });

  it('describes a node with its script fields, editable ones as they are and the rest previewed', () => {
    const scene = guardScene();
    try {
      const guard = scene.getNodeById('g') as any;
      guard.target = scene.getNodeById('hat');
      const detail = describeNode(guard);
      expect(detail).toMatchObject({ id: 'g', name: 'Guard', type: 'node', spawned: true, visible: true, processMode: 'inherit', script: 'Guard' });
      expect(Object.fromEntries(detail.fields.map(f => [f.name, f.value]))).toEqual({
        speed: { kind: 'number', value: 2 },
        alert: { kind: 'boolean', value: false },
        callsign: { kind: 'string', value: 'G1' },
        home: { kind: 'vector', value: [1, 2, 3] },
        target: { kind: 'node', id: 'hat', name: 'Hat' },
        log: { kind: 'other', text: 'Array(0)' },
      });
      expect(liveValue(new Float32Array([1, 2]))).toEqual({ kind: 'vector', value: [1, 2] });
    } finally { scene.dispose(); }
  });

  it('takes an edit of the kind a field or property holds, and refuses the rest', () => {
    const scene = guardScene();
    try {
      const guard = scene.getNodeById('g') as any;
      const home = guard.home;
      expect(applyLiveEdit(guard, { key: 'field', field: 'speed', value: 5 })).toBe(true);
      expect(applyLiveEdit(guard, { key: 'field', field: 'home', value: [4, 5, 6] })).toBe(true);
      expect(applyLiveEdit(guard, { key: 'field', field: 'alert', value: 'yes' })).toBe(false);
      expect(applyLiveEdit(guard, { key: 'field', field: 'name', value: 'x' })).toBe(false);
      expect(applyLiveEdit(guard, { key: 'field', field: 'log', value: 1 })).toBe(false);
      expect([guard.speed, guard.alert, guard.home]).toEqual([5, false, [4, 5, 6]]);
      // Written into the array the script holds.
      expect(guard.home).toBe(home);

      expect(applyLiveEdit(guard, { key: 'position', value: [1, 2, 3] })).toBe(true);
      expect(Array.from(guard.position)).toEqual([1, 2, 3]);
      expect(applyLiveEdit(guard, { key: 'name', value: '  Captain ' })).toBe(true);
      expect(guard.name).toBe('Captain');
      expect(applyLiveEdit(guard, { key: 'name', value: ' ' })).toBe(false);
      expect(applyLiveEdit(guard, { key: 'processMode', value: 'always' })).toBe(true);
      expect(guard.processMode).toBe('always');
      expect(applyLiveEdit(guard, { key: 'processMode', value: 'sometimes' as any })).toBe(false);
      expect(applyLiveEdit(guard, { key: 'visible', value: false })).toBe(true);
      expect(guard.authoredVisible).toBe(false);
    } finally { scene.dispose(); }
  });
});

describe('the Game tree, Studio side', () => {
  const row = (id: string, depth: number, children = 0): LiveTreeNode => ({ id, name: id, type: 'node', depth, children });
  const nodes = [row('root', 0, 2), row('Player', 1, 1), row('Camera', 2, 0), row('Level', 1, 2), row('Door', 2, 1), row('Handle', 3, 0), row('Lamp', 2, 0)];

  it('opens the root and nothing else until asked, and a filter shows matches with their ancestors', () => {
    expect(liveRows(nodes, new Map(), '').map(r => r.node.id)).toEqual(['root', 'Player', 'Level']);
    expect(liveRows(nodes, new Map([['Level', true]]), '').map(r => r.node.id)).toEqual(['root', 'Player', 'Level', 'Door', 'Lamp']);
    expect(liveRows(nodes, new Map([['root', false]]), '').map(r => r.node.id)).toEqual(['root']);
    expect(liveRows(nodes, new Map(), 'hand').map(r => r.node.id)).toEqual(['root', 'Level', 'Door', 'Handle']);
    // A match whose children all miss shows closed.
    expect(liveRows(nodes, new Map(), 'door').map(r => [r.node.id, r.open])).toEqual([['root', true], ['Level', true], ['Door', false]]);
  });

  it('shows an edit at once', () => {
    const detail = {
      id: 'g', name: 'Guard', type: 'node', spawned: true, position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1],
      visible: true, processMode: 'inherit' as const, groups: [], script: 'Guard',
      fields: [{ name: 'speed', value: { kind: 'number' as const, value: 2 } }],
    };
    expect(withEdit(detail, { key: 'position', value: [1, 2, 3] }).position).toEqual([1, 2, 3]);
    expect(withEdit(detail, { key: 'field', field: 'speed', value: 9 }).fields).toEqual([{ name: 'speed', value: { kind: 'number', value: 9 } }]);
  });

  it('asks the game for its tree, again of every new page, and hands on what the game sends', async () => {
    const sent: PlayMessage[] = [];
    let deliver: (m: unknown) => void = () => {};
    const env: WindowPlayEnv = {
      newSessionId: () => 's1',
      openChannel: cb => { deliver = cb; return { post: m => sent.push(m), close: () => {} }; },
      openWindow: () => true, closeWindow: () => {}, focusWindow: () => {},
      popupsCanBeBlocked: false,
      pack: async () => 1, dropSession: async () => {},
      holdOwnerLock: () => null, watchGameLock: () => false, onWindowEvent: () => null,
      emitLog: () => {}, notify: () => {}, log: () => {},
      now: () => 0, setTimeout: () => 0, clearTimeout: () => {},
    };
    const c = new WindowPlayController(env);
    const heard: string[] = [];
    c.onLive(e => heard.push(e.type));
    c.watchLive(true, 'g');
    expect(sent).toEqual([]);
    c.start(async () => ({}), { width: 1, height: 1, title: 'Game' });
    await new Promise(r => setTimeout(r, 0)); await new Promise(r => setTimeout(r, 0));
    sent.length = 0;
    deliver({ to: 'editor', session: 's1', type: 'hello', state: { phase: 'waiting' } });
    expect(sent.filter(m => m.type === 'live-watch')).toEqual([{ to: 'game', session: 's1', type: 'live-watch', watch: true, inspect: 'g' }]);
    c.editLive('g', { key: 'visible', value: false });
    expect(sent.at(-1)).toEqual({ to: 'game', session: 's1', type: 'live-edit', id: 'g', edit: { key: 'visible', value: false } });
    deliver({ to: 'editor', session: 's1', type: 'live-tree', tree: { scene: 'Keep', nodes: [], total: 0 } });
    deliver({ to: 'editor', session: 's1', type: 'live-node', id: 'g', node: null });
    expect(heard).toEqual(['live-tree', 'live-node']);
    c.dispose();
  });
});
