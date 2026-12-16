import { vec3 } from "gl-matrix";
import { v4 as uuidv4 } from 'uuid';
import { ModelNode } from "./modelNode";
import { Node } from "./node";
import { parseOctahedralInfo, type OctahedralImpostorInfo } from "../../../graphics/octahedralInfo";

/**
 * A LOD group's far stand-in: an octahedral impostor (terrain/octahedralImpostor.ts) of its level-0 model, drawn
 * past `distance` in place of every level -- what a foliage layer draws its far plants with, for one placed model.
 * The atlas and its normals are captured in the level-0 subtree's own space (`info`).
 */
export interface LodImpostor {
    /** Metres from the camera to the group's bounding sphere, past which the impostor replaces the levels. */
    distance: number;
    textureId: string;
    normalId: string;
    info: OctahedralImpostorInfo;
}

/** A serialized impostor, or null when it is missing a field the draw needs. */
export function parseLodImpostor(json: any): LodImpostor | null {
    if (!json || typeof json !== 'object') return null;
    const info = parseOctahedralInfo(json.info);
    const distance = Number(json.distance);
    if (!info || !(distance > 0) || typeof json.textureId !== 'string' || !json.textureId
        || typeof json.normalId !== 'string' || !json.normalId) return null;
    return { distance, textureId: json.textureId, normalId: json.normalId, info };
}

/**
 * Distance-based level-of-detail switching over its own children, and past the last level an octahedral
 * impostor when it has one (render/foliage.ts draws those, batched by atlas).
 */

export class LodGroupNode extends Node {
    public distances: number[] = [0];
    public cullDistance: number = 0;
    /** The far stand-in drawn past its distance instead of any level; null for none. */
    public impostor: LodImpostor | null = null;
    /**
     * Whether this engine draws LOD impostors: the Foliage & instancing feature's foliage passes do (render/foliage.ts sets
     * it). An application built without that feature keeps a group's last mesh level instead of hiding it for nothing.
     */
    public static impostorsDrawn = false;

    private _activeLod: number = 0;
    private _distanceCulled: boolean = false;
    private _impostorActive: boolean = false;

    constructor(name: string, id: string = uuidv4()) {
        super(name, 'lodGroup', id);
    }

    public get activeLod(): number { return this._activeLod; }
    public get distanceCulled(): boolean { return this._distanceCulled; }
    /** Whether the impostor stands in for the levels this frame (they are all hidden then). */
    public get impostorActive(): boolean { return this._impostorActive && !this._distanceCulled && !!this.impostor; }

    // Show exactly the active level, or nothing while distance-culled or drawn as the impostor.
    private _applyActiveLod(): void {
        const none = this._distanceCulled || (this._impostorActive && !!this.impostor);
        for (let i = 0; i < this._children.length; i++)
            this._children[i].setLodVisible(!none && i === this._activeLod);
    }

    /**
     * Show every level at once (true), or go back to the active one (false). For a frame that draws everything
     * the group can show, so each level's materials are built before the camera first comes near or goes far
     * (Renderer.prepareShaders); never left on.
     */
    public showAllLevels(all: boolean): void {
        if (all) for (const child of this._children) child.setLodVisible(true);
        else this._applyActiveLod();
    }

    /**
     * Pick the level from the camera's distance to the *surface* of the group's bounding sphere.
     * Thresholds carry ×0.9 hysteresis: coarsen and cull immediately, refine only once inside it.
     */
    public updateLod(camPos: vec3): void {
        if (this._children.length === 0) return;

        const sphere = this.getBoundingSphere();
        const d = Math.max(0, vec3.distance(camPos, sphere.center) - sphere.radius);

        const culled = this.cullDistance > 0 &&
            (this._distanceCulled ? d > this.cullDistance * 0.9 : d > this.cullDistance);
        if (culled !== this._distanceCulled) {
            this._distanceCulled = culled;
            this._applyActiveLod();
        }
        if (culled) return;

        // Past the impostor's distance every level hides and the impostor draws: coarsen at once, refine
        // only once inside 0.9 of it, as the levels do.
        const imp = LodGroupNode.impostorsDrawn ? this.impostor : null;
        const far = !!imp && (this._impostorActive ? d > imp.distance * 0.9 : d > imp.distance);
        if (far !== this._impostorActive) {
            this._impostorActive = far;
            this._applyActiveLod();
        }
        if (far) return;

        let target = 0;
        for (let i = Math.min(this._children.length, this.distances.length) - 1; i > 0; i--) {
            if (d >= this.distances[i]) { target = i; break; }
        }
        if (target > this._activeLod ||
            (target < this._activeLod && d < this.distances[this._activeLod] * 0.9)) {
            this._activeLod = target;
            this._applyActiveLod();
        }
    }

    /**
     * Union of the level-0 subtree's ModelNode spheres. Level 0 is the authored mesh, so its bound
     * serves the whole group. Uses the shared per-frame _worldSphere cache.
     */
    public getBoundingSphere(): { center: vec3; radius: number } {
        if (!this._worldSphereDirty) return this._worldSphere;

        let found = false;
        const center = vec3.create();
        let radius = 0;
        const merge = (s: { center: vec3; radius: number }) => {
            if (!found) { vec3.copy(center, s.center); radius = s.radius; found = true; return; }
            const dist = vec3.distance(center, s.center);
            if (dist + s.radius <= radius) return;              // s inside current
            if (dist + radius <= s.radius) {                    // current inside s
                vec3.copy(center, s.center); radius = s.radius; return;
            }
            const newRadius = (dist + radius + s.radius) / 2;
            vec3.lerp(center, center, s.center, (newRadius - radius) / dist);
            radius = newRadius;
        };
        const visit = (node: Node) => {
            if (node instanceof ModelNode) merge(node.getBoundingSphere());
            for (const child of node.children) visit(child);
        };
        if (this._children[0]) visit(this._children[0]);
        if (!found) return super.getBoundingSphere();

        vec3.copy(this._worldSphere.center, center);
        this._worldSphere.radius = radius;
        this._worldSphereDirty = false;
        return this._worldSphere;
    }

    protected _serializePayload(): any {
        return {
                    distances: [...this.distances],
                    cullDistance: this.cullDistance,
                    // Omitted without one, so a group that never had one serializes exactly as before.
                    ...(this.impostor ? { impostor: {
                        distance: this.impostor.distance, textureId: this.impostor.textureId, normalId: this.impostor.normalId,
                        info: { frames: this.impostor.info.frames, radius: this.impostor.info.radius, center: [...this.impostor.info.center] },
                    } } : {}),
        };
    }

    public static parse(parent: Node, json: any) {
        const node = new LodGroupNode(json.name, json.id);
        node.distances = Array.isArray(json.distances) && json.distances.length ? json.distances.map(Number) : [0];
        node.cullDistance = typeof json.cullDistance === 'number' ? json.cullDistance : 0;
        node.impostor = parseLodImpostor(json.impostor);
        Node.finishParse(node, parent, json);
    }

    protected _afterParse(_json: any): void {
        this._applyActiveLod(); // children exist only after finishParse: start showing level 0
    }
}
