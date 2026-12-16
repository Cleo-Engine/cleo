// Hot reload: a script saved while the application runs takes effect in it at once, with no restart. In-Studio Play
// puts it on its play scene (EngineContext.saveScriptSource); an application in a window gets it over the play channel
// (protocol.ts, `scripts`) and puts it on its own (player/session.tsx). Both through here, onto the engine's
// hotReloadScripts.
//
// A node is matched to its script by its link to the asset (`__scriptId`), which every build keeps: the play scene's
// nodes, the baked templates a script spawns from, and the scenes an application in a window has yet to load.

import { hotReloadScripts, type HotReloadResult, type Node, type Scene, type ScriptReload } from 'cleo';
import { SCRIPT_ID_VAR } from '../../utils/scripts';
import type { ChangedScript } from './protocol';

export type { ChangedScript };

const linkOf = (json: any): unknown => json?.variables?.[SCRIPT_ID_VAR]?.value;

/** What the engine's hotReloadScripts takes for `scripts`: each class script by its nodes, every one as a module. */
export function reloadPlan(scripts: readonly ChangedScript[]): { reloads: ScriptReload[]; modules: Record<string, string> } {
  const modules: Record<string, string> = {};
  // A class script is importable too (`class Hollow extends EnemyBase`), so every one with a path is a module.
  for (const s of scripts) if (s.path) modules[s.path] = s.source;
  const reloads = scripts.filter(s => s.kind === 'class').map((s): ScriptReload => ({
    source: s.source,
    path: s.path,
    nodes: (node: Node) => node.getVariable(SCRIPT_ID_VAR) === s.assetId,
    templateNodes: json => linkOf(json) === s.assetId,
  }));
  return { reloads, modules };
}

/** Put `scripts` on a running scene, and on the templates it spawns from. */
export function applyScriptChanges(scene: Scene, scripts: readonly ChangedScript[]): HotReloadResult {
  const { reloads, modules } = reloadPlan(scripts);
  return hotReloadScripts(scene, reloads, modules);
}

/**
 * Give a scene's JSON, before it is built, the class scripts saved since the application started (`saved`, by asset
 * id): an application in a window loads each later scene from the pack it started with, which has the old ones.
 */
export function patchSceneScripts(tree: any, saved: ReadonlyMap<string, ChangedScript>): void {
  if (!saved.size) return;
  const visit = (json: any) => {
    if (!json || typeof json !== 'object') return;
    if (typeof json.script === 'string') {
      const link = linkOf(json);
      const script = typeof link === 'string' ? saved.get(link) : undefined;
      if (script?.kind === 'class') json.script = script.source;
    }
    for (const child of json.children ?? []) visit(child);
  };
  visit(tree);
}
