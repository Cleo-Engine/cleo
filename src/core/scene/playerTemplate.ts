// What makes a template something a player can be made from: a Controller a player drives, controlling a
// Character, a Character Body 2D or a Vehicle inside the same template. Pure JSON, no imports beyond the control
// legacy reader, so the editor's Player Spawn picker, the runtime's warning, the agent bridge and the tests all
// judge a template the same way.

import { readControlledId } from './nodes/controlLegacy';

/** The node types a Controller can control. */
const CONTROLLABLE_TYPES = ['character', 'characterBody2D', 'vehicle'] as const;
export type ControllableType = typeof CONTROLLABLE_TYPES[number];

/** The player's controller in a template, and what it controls. */
export interface PlayerControl {
    controllerId: string;
    controllerName: string;
    controlledId: string;
    controlledName: string;
    controlledType: ControllableType;
}

interface Walked { byId: Map<string, any>; controllers: any[] }

function walk(root: any): Walked {
    const byId = new Map<string, any>();
    const controllers: any[] = [];
    const visit = (n: any): void => {
        if (!n || typeof n !== 'object') return;
        if (typeof n.id === 'string' && n.id) byId.set(n.id, n);
        if (n.type === 'controller') controllers.push(n);
        if (Array.isArray(n.children)) for (const c of n.children) visit(c);
    };
    visit(root);
    return { byId, controllers };
}

/** A controller a player drives: Source Player, which is also what an unset source reads as. */
const drivenByPlayer = (controller: any): boolean => (controller.controlSource ?? 'player') === 'player';

/**
 * The first Controller in `templateNode` (a template's node JSON) that a player drives and that controls a
 * Character, a Character Body 2D or a Vehicle inside the template; null when there is none.
 */
export function playerControlIn(templateNode: unknown): PlayerControl | null {
    const { byId, controllers } = walk(templateNode);
    for (const controller of controllers) {
        if (!drivenByPlayer(controller)) continue;
        const id = readControlledId(controller);
        const target = id ? byId.get(id) : undefined;
        if (!target || !(CONTROLLABLE_TYPES as readonly string[]).includes(target.type)) continue;
        return {
            controllerId: String(controller.id ?? ''),
            controllerName: String(controller.name ?? 'Controller'),
            controlledId: id!,
            controlledName: String(target.name ?? ''),
            controlledType: target.type as ControllableType,
        };
    }
    return null;
}

/** Whether a player can be made from this template (see {@link playerControlIn}). */
export function isPlayerTemplate(templateNode: unknown): boolean {
    return playerControlIn(templateNode) !== null;
}

/** Why a player cannot be made from this template, in a sentence; null when it can. */
export function playerTemplateProblem(templateNode: unknown): string | null {
    if (!templateNode || typeof templateNode !== 'object') return 'it is empty';
    if (playerControlIn(templateNode)) return null;
    const { byId, controllers } = walk(templateNode);
    if (controllers.length === 0) return 'it has no Controller';
    const forPlayer = controllers.filter(drivenByPlayer);
    if (forPlayer.length === 0) return `its Controller "${controllers[0].name ?? 'Controller'}" is not driven by a player (Source: ${controllers[0].controlSource})`;
    const c = forPlayer[0];
    const id = readControlledId(c);
    if (!id) return `its Controller "${c.name ?? 'Controller'}" controls nothing`;
    const target = byId.get(id);
    if (!target) return `its Controller "${c.name ?? 'Controller'}" controls a node outside the template`;
    return `its Controller "${c.name ?? 'Controller'}" controls "${target.name ?? id}", which is not a Character, a Character Body 2D or a Vehicle`;
}
