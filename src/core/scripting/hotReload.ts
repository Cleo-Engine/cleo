import type { Node } from '../scene/nodes/node';
import type { Scene } from '../scene/scene';
import { compileScript, reloadScriptModules } from './scriptRuntime';
import { reloadScriptFactory } from '../scene/nodes/nodeScripting';
import { registeredTemplates } from '../scene/templates';
import { logScriptError } from './scriptErrors';
import { Logger } from '../logger';

// HOT RELOAD: scripts saved while the game runs take effect in it, without a restart (Godot reloads GDScript the same
// way). Studio's Play calls this on the running scene, and a game window started with Play in window does on its own.
//
// Each script node of a changed class script gets the new class on the very node it runs on (nodeScripting's
// reloadScriptFactory): its fields keep their values, new ones get their defaults, it neither starts nor spawns
// again, and an `onReload()` it defines runs once. A changed module (a helper, or a base class others extend) is
// evaluated again, which resets its own top-level state, and the scripts that import it are reloaded with it.

/** One class script to put on the nodes that run it. */
export interface ScriptReload {
    source: string;
    /** Its project path ('/Enemies/Hollow'): its relative imports resolve against it, and devtools name it by it. */
    path?: string;
    /** The nodes that run it. */
    nodes: (node: Node) => boolean;
    /**
     * The template nodes (their baked JSON) that carry it: they take the new source, so a copy spawned from then on
     * runs the new version too.
     */
    templateNodes?: (json: any) => boolean;
}

export interface HotReloadResult {
    /** Nodes that took a new version. */
    nodes: number;
    /** Scripts that did not compile, by path: their nodes keep running the version they had. */
    failed: string[];
    /** Nodes running a legacy (non-class) script, which only a restart changes. */
    skipped: number;
}

/**
 * Put new script versions on a running scene: `modules` (module id -> source) first, then each class script in
 * `reloads` on every node of the scene (dormant ones too) its `nodes` picks, and into the registered templates' nodes
 * its `templateNodes` picks.
 */
export function hotReloadScripts(scene: Scene, reloads: readonly ScriptReload[], modules?: Record<string, string>): HotReloadResult {
    const result: HotReloadResult = { nodes: 0, failed: [], skipped: 0 };
    if (modules && Object.keys(modules).length) reloadScriptModules(modules);
    const all: Node[] = [];
    const walk = (n: Node) => { all.push(n); for (const c of n.children) walk(c); };
    walk(scene.root);
    for (const reload of reloads) {
        const targets = all.filter(n => reload.nodes(n));
        if (!targets.length && !reload.templateNodes) continue;
        let factory;
        try { factory = compileScript(reload.source, { path: reload.path }); }
        catch (e) {
            logScriptError(`Not reloaded: ${reload.path ?? 'a script'} does not compile`, e, 'Script');
            result.failed.push(reload.path ?? '');
            continue;
        }
        if (reload.templateNodes) for (const template of registeredTemplates()) {
            const visit = (json: any) => {
                if (!json || typeof json !== 'object') return;
                if (typeof json.script === 'string' && reload.templateNodes!(json)) json.script = reload.source;
                for (const child of json.children ?? []) visit(child);
            };
            visit(template.node);
        }
        for (const node of targets) {
            try {
                if (reloadScriptFactory(node, factory)) result.nodes++;
                else result.skipped++;
            } catch (e) {
                logScriptError(`Not reloaded on node ${node.name}`, e, 'Script');
            }
        }
    }
    if (result.nodes) Logger.info(`Reloaded ${result.nodes} script node${result.nodes === 1 ? '' : 's'}`, 'Script');
    if (result.skipped) Logger.warn(`${result.skipped} node${result.skipped === 1 ? ' runs' : 's run'} an old-style script (this.onUpdate = ...), which takes a change only on Restart`, 'Script');
    return result;
}
