import type { Node } from "./nodes/node";
import type { Scene } from "./scene";
import type { ColliderNode } from "./nodes/colliderNode";
import { isEditorOwnedName } from "./editorOwnership";
import { colliderObstacle, type SpawnHeightfield, type SpawnObstacle, type SpawnWorld } from "../../physics/spawnClearance";

// The solids of a live scene, for spawnClearance: every Collider node's shapes and every landscape, read from the
// nodes (an edited scene has no bodies). Shared by the editor's Player Spawn marker and the spawn itself.

/**
 * What would be there when the scene starts: every Collider that simulates (a ghost, Simulate physics off, pushes
 * nothing), skipping editor-owned nodes, the subtrees `exclude` names, and subtrees that start dormant (while
 * editing) or are asleep (while running). Triggers are sensors and never count.
 */
export function spawnWorldOf(scene: Scene, exclude?: (node: Node) => boolean): SpawnWorld {
    const obstacles: SpawnObstacle[] = [];
    const editing = scene.spawnRulesEnabled === false;
    const visit = (n: Node): void => {
        // By name, not Node.isEditorOwned: that is inherited, and a template tab's whole content sits under an
        // editor-owned holder.
        if (isEditorOwnedName(n.name) || exclude?.(n)) return;
        if (editing ? !n.spawnOnStart : !n.spawned) return;
        if (n.nodeType === 'collider' && !n.markForRemoval) {
            const c = n as ColliderNode;
            if (c.simulatePhysics && (editing || c.physicsEnabled) && c.shapes.length) {
                const o = colliderObstacle(c.id, c.name, c.layer, c.mask, c.shapes, c.worldPosition, c.worldQuaternion, c.worldScale);
                if (o) obstacles.push(o);
            }
        }
        for (const child of n.children) visit(child);
    };
    for (const child of scene.root.children) visit(child);

    const heightfields: SpawnHeightfield[] = [];
    for (const landscape of scene.landscapes as Iterable<Node & { terrain?: any }>) {
        if (exclude?.(landscape)) continue;
        const terrain = landscape.terrain;
        if (!terrain || typeof terrain.heightAt !== 'function') continue;
        const o = terrain.origin, half = terrain.size / 2;
        heightfields.push({
            name: landscape.name,
            contains: (x, z) => Math.abs(x - o[0]) <= half && Math.abs(z - o[2]) <= half,
            heightAt: (x, z) => o[1] + terrain.heightAt(x - o[0], z - o[2]),
        });
    }
    return { obstacles, heightfields };
}

/**
 * A number that changes whenever anything {@link spawnWorldOf} reads may have: Collider moves and edits, and
 * landscape sculpting. Cheap enough to take every frame, so a marker recomputes only when it must.
 */
export function spawnWorldSignature(scene: Scene): number {
    let h = 0;
    const mix = (v: number) => { h = (Math.imul(h ^ v, 0x01000193) + 0x9e3779b9) | 0; };
    const visit = (n: Node): void => {
        if (isEditorOwnedName(n.name)) return;
        mix(n.spawnOnStart ? 1 : 2);
        if (n.nodeType === 'collider') {
            const c = n as ColliderNode;
            mix(c.transformVersion); mix(c.layer); mix(c.mask); mix(c.simulatePhysics ? 3 : 4);
            mix(c.shapes.length); mix(shapeStamp(c.shapes));
        }
        for (const child of n.children) visit(child);
    };
    visit(scene.root);
    for (const landscape of scene.landscapes as Iterable<Node & { terrain?: any }>) {
        mix(landscape.transformVersion);
        mix(landscape.terrain?.heightsVersion ?? 0);
    }
    return h;
}

/**
 * A number from what sizes and places a Collider's shapes. The inspector edits shapes in place as often as it
 * replaces the array, so it follows the values, not the array; a hull counts by its vertex count.
 */
function shapeStamp(shapes: readonly any[]): number {
    let h = 17;
    const mix = (v: unknown) => { h = (Math.imul(h, 31) + (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 1000) : 7)) | 0; };
    for (const s of shapes) {
        if (!s || typeof s !== 'object') continue;
        mix(String(s.type).length * 131 + String(s.type).charCodeAt(0));
        for (const k of ['width', 'height', 'depth', 'radius']) mix(s[k]);
        for (const v of s.offset ?? []) mix(v);
        for (const v of s.rotation ?? []) mix(v);
        mix(s.vertices?.length ?? 0);
    }
    return h;
}
