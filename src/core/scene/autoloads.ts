import type { Node } from './nodes/node';
import type { Scene } from './scene';
import { getTemplate } from './templates';
import { stableHexId } from '../math';
import { Logger } from '../logger';

// AUTOLOADS: templates an application makes once, when it starts, that then live across every scene switch — a music
// director, the player's inventory, a quest log, a pause menu.
//
// The project names them (Options ▸ Project ▸ Published application ▸ Autoloads); the host running the application
// (Studio's Play, the published player, a NetSync host) hands each scene it starts to `bringAutoloads`. The first time
// they are instantiated in it, like any spawned copy, and start with it; after that the very same nodes are carried
// into the next scene before the one left is taken apart: their state, timers and input routing go with them, and they
// neither start nor spawn again. A script finds one with `App.autoload('Music')`.
//
// Their ids come from their template's (as a Start Point's do), so every run and every NetSync peer has the same.
// Physics is the scene's: a collider in an autoload does not carry across a switch, so keep them to logic and UI.

interface Autoload {
    /** The template it was made from: its id, and its name (how a script asks for it). */
    templateId: string;
    name: string;
    node: Node;
}

let live: Autoload[] = [];
// Whether this application has made them: from then on scenes only receive them (even once a script removed every one).
let made = false;

/** Whether the application's autoloads have been made (and not cleared since). */
export function hasAutoloads(): boolean { return made; }

/** The application's autoload made from template `nameOrId` (its name or its id), or undefined. */
export function autoloadNode(nameOrId: string): Node | undefined {
    return live.find(a => a.name === nameOrId || a.templateId === nameOrId)?.node;
}

/** Every autoload the application has, in the order the project lists them. */
export function autoloadNodes(): Node[] { return live.map(a => a.node); }

/** Forget the application's autoloads: an application ending (Studio's Stop, Restart). The nodes go with their scene. */
export function clearAutoloads(): void { live = []; made = false; }

/**
 * Give `scene`, about to start, the application's autoloads. The first scene of an application makes them, one copy of
 * each template in `list` (ids or names, in order; a missing one is reported and skipped). Every scene after it (`from`
 * being the scene it replaces, before that one is disposed) receives the same nodes, carried over alive.
 */
export function bringAutoloads(scene: Scene, from: Scene | null, list: readonly string[]): void {
    if (made) {
        if (from && from !== scene) {
            for (const a of live) if (a.node.scene === from) from._carryNodeTo(a.node, scene);
            // An autoload a script removed is gone for good.
            live = live.filter(a => a.node.scene === scene);
        }
        return;
    }
    made = true;
    for (const key of list) {
        const template = getTemplate(key);
        if (!template) {
            Logger.warn(`Autoload "${key}": no such template in this application; it is skipped.`, 'Scene');
            continue;
        }
        if (live.some(a => a.templateId === template.id)) continue;
        const node = scene.instantiate(template.id, {
            idFrom: id => stableHexId(`autoload/${template.id}/${id}`),
        });
        if (node) live.push({ templateId: template.id, name: template.name, node });
    }
}
