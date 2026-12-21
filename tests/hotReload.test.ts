import { describe, it, expect, afterEach, vi } from 'vitest';
import { Node } from '../src/core/scene/nodes/node';
import { Scene } from '../src/core/scene/scene';
import { attachScriptFactory, scriptInfoOf } from '../src/core/scene/nodes/nodeScripting';
import { compileScript, addScriptModuleSources, resetScriptModules } from '../src/core/scripting/scriptRuntime';
import { hotReloadScripts } from '../src/core/scripting/hotReload';
import { Logger } from '../src/core/logger';
import '../src/cleo';

// Hot reload: a script saved while the application runs takes effect on the nodes running it, without a restart. The
// node keeps its field values and does not start again; what the new version adds comes in.

const V1 = `import { Node } from 'cleo'
export default class Spinner extends Node {
  speed = 1
  count = 0
  starts = 0
  onStart() { this.starts++ }
  onUpdate() { this.count += this.speed }
  greet() { return 'v1' }
}`;

const V2 = `import { Node } from 'cleo'
import { every } from 'cleo/decorators'
export default class Spinner extends Node {
  speed = 1
  count = 0
  starts = 0
  bonus = 100
  ticks = 0
  reloaded = false
  onStart() { this.starts++ }
  onUpdate() { this.count += this.speed * 10 }
  @every(0.01) tick() { this.ticks++ }
  onReload() { this.reloaded = true }
}`;

function running(source: string, path?: string) {
    const scene = new Scene();
    const node = new Node('Spinner') as any;
    attachScriptFactory(node, compileScript(source, { path }));
    scene.addNode(node);
    scene.start();
    return { scene, node };
}

afterEach(() => resetScriptModules());

describe('hot reload', () => {
    it('puts the new version on the running node: its values kept, new fields in, no second start', () => {
        const { scene, node } = running(V1);
        try {
            scene.update(1 / 60, 0, false);
            node.speed = 5;
            expect([node.count, node.greet()]).toEqual([1, 'v1']);
            expect(scriptInfoOf(node)).toEqual({ className: 'Spinner', fields: ['speed', 'count', 'starts'] });

            const result = hotReloadScripts(scene, [{ source: V2, nodes: n => n === node }]);
            expect(result).toEqual({ nodes: 1, failed: [], skipped: 0 });
            expect(node.speed).toBe(5);
            expect(node.bonus).toBe(100);
            expect(node.greet).toBeUndefined();
            expect(node.reloaded).toBe(true);
            expect(scriptInfoOf(node)?.fields).toEqual(['speed', 'count', 'starts', 'bonus', 'ticks', 'reloaded']);
            scene.update(1 / 60, 0, false);
            expect(node.count).toBe(51);
            expect(node.starts).toBe(1);
            // The new version's decorators run too.
            expect(node.ticks).toBe(1);
        } finally { scene.dispose(); }
    });

    it('a changed module is evaluated again, and a script importing it sees its new exports', () => {
        addScriptModuleSources({ '/Shared/Tuning': 'export const factor = 2' });
        const source = `import { Node } from 'cleo'
import { factor } from '@/Shared/Tuning'
export default class Thing extends Node { value() { return factor } }`;
        const { scene, node } = running(source, '/Things/Thing');
        try {
            expect(node.value()).toBe(2);
            hotReloadScripts(scene, [{ source, path: '/Things/Thing', nodes: n => n === node }], { '/Shared/Tuning': 'export const factor = 3' });
            expect(node.value()).toBe(3);
        } finally { scene.dispose(); }
    });

    it('a version that does not compile is reported, and the node keeps the one it had', () => {
        const { scene, node } = running(V1);
        const error = vi.spyOn(Logger, 'error').mockImplementation(() => {});
        try {
            const result = hotReloadScripts(scene, [{ source: 'export default class {', path: '/Broken', nodes: n => n === node }]);
            expect(result.failed).toEqual(['/Broken']);
            expect(node.greet()).toBe('v1');
        } finally { scene.dispose(); error.mockRestore(); }
    });

    it('an old-style script is left for a restart', () => {
        const { scene, node } = running(`this.onUpdate = () => {}`);
        const warn = vi.spyOn(Logger, 'warn').mockImplementation(() => {});
        try {
            expect(hotReloadScripts(scene, [{ source: `this.onUpdate = () => {}`, nodes: n => n === node }]).skipped).toBe(1);
        } finally { scene.dispose(); warn.mockRestore(); }
    });
});
