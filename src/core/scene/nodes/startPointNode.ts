import { vec3 } from "gl-matrix";
import { v4 as uuidv4 } from 'uuid';
import { CleoEngine } from "../../engine";
import { Logger } from "../../logger";
import { Node } from "./node";
import { getTemplate } from "../templates";
import { stableHexId, yawFromDirection } from "../../math";
import { playerTemplateProblem } from "../playerTemplate";
import { spawnClearance, templateFootprint } from "../../../physics/spawnClearance";
import { spawnWorldOf } from "../spawnWorld";
import type { Scene } from "../scene";
import type { CameraNode } from "./cameraNode";
import { readStartPointPayload } from "./startPointLegacy";
import { isCameraType } from "./nodeType";

/**
 * Where the player starts: when the scene starts, it makes a copy of its template here, the template's root at
 * this node's position and facing its way (turned about world up only, so the player stands upright). The
 * template is one whose Controller a player drives (see playerTemplate.ts); Studio lists only those.
 *
 * - **Every awake Start Point spawns**, so two make two players. One with Spawn on start off waits: it makes its
 *   player when it is woken (`spawn()`), which is how a checkpoint or a second player's start is built.
 * - **The copy's ids come from this node's**, so every machine that loads the scene, and every run of it, makes
 *   the same ids: a multiplayer host and its peers agree on it as on a placed node, and a save that kept a Saved
 *   copy brings that copy back, which this node then adopts instead of making a second.
 * - **It takes the view**: the copy's first active Camera becomes the scene's camera, unless something already
 *   claimed it (Studio's Simulate keeps its own).
 * - It never spawns while the scene is being edited. There it shows where the player will stand, green when the
 *   template fits and red when it would start inside something.
 *
 * `spawnPlayer()` makes another copy whenever a script asks (a respawn); `player` is the latest.
 */
export class StartPointNode extends Node {
    /** The template the player is made from, by id (a renamed template keeps it); null for none. */
    public templateId: string | null = null;

    // Distinctive names: a script may extend this class, and a private field shadows a script method of the same
    // name (scripts compile separately and cannot see the clash).
    private _startPointCopy: Node | null = null;
    private _startPointWarned = false;
    private _spawnMarkerRadius = 0.4;
    private _spawnMarkerHeight = 1.8;

    constructor(name: string, id: string = uuidv4()) {
        super(name, 'startPoint', id);
    }

    /** The player this spawn made (or adopted from a save) last, while it is still in the scene; else null. */
    public get player(): Node | null {
        const p = this._startPointCopy;
        return p && p.scene && !p.markForRemoval ? p : null;
    }

    /**
     * Make a new player here now, whatever this spawn made before (which stays: remove it first for a respawn).
     * Returns its root, or null when there is no template a player can be made from (which is logged).
     */
    public spawnPlayer(): Node | null {
        return this._spawnPlayerCopy(false);
    }

    /** The yaw a copy is made with: this node's facing about world up, degrees. */
    public get spawnYaw(): number {
        const f = this.worldForward;
        return Math.abs(f[0]) < 1e-9 && Math.abs(f[2]) < 1e-9 ? 0 : yawFromDirection(f[0], f[2]);
    }

    /**
     * Studio's marker reports the template's size here, so a click on the marker's column picks this
     * node (see {@link pickBox}).
     */
    public _setSpawnMarkerExtent(radius: number, height: number): void {
        this._spawnMarkerRadius = Math.max(0.1, radius);
        this._spawnMarkerHeight = Math.max(0.2, height);
    }

    /** Picked by the column the player would stand in, not by its (empty) bounds. Raycaster asks for this by name. */
    public pickBox(): { min: vec3, max: vec3 } {
        const p = this.worldPosition, r = this._spawnMarkerRadius;
        return {
            min: vec3.fromValues(p[0] - r, p[1], p[2] - r),
            max: vec3.fromValues(p[0] + r, p[1] + this._spawnMarkerHeight, p[2] + r),
        };
    }

    /** @internal Node.spawn's hook: a spawn woken in a running scene makes its player, unless it has one. */
    protected override _cleoAfterWake(): void {
        if (this.player || !startPointsRun(this._scene)) return;
        this._spawnAtStart();
    }

    /** @internal The start of the scene, or a wake: adopt a copy a save brought back, else make one. */
    public _spawnAtStart(): Node | null {
        const scene = this._scene;
        if (!scene || !this.templateId) return this._spawnPlayerCopy(true);
        const restored = scene.getNodeById(this._derivedId(rootIdOf(getTemplate(this.templateId)?.node)));
        if (restored && !restored.markForRemoval) {
            this._startPointCopy = restored;
            this._takeTheView(restored);
            return restored;
        }
        return this._spawnPlayerCopy(true);
    }

    private _derivedId(templateNodeId: string): string {
        // Still `playerSpawn/`, the name it had when saves and multiplayer sessions began deriving ids from it.
        return stableHexId(`playerSpawn/${this.id}/${templateNodeId}`);
    }

    private _spawnPlayerCopy(derivedIds: boolean): Node | null {
        const scene = this._scene;
        if (!scene) return null;
        const template = this.templateId ? getTemplate(this.templateId) : undefined;
        const problem = !this.templateId ? 'it has no template'
            : !template ? `its template "${this.templateId}" is not in the application`
            : playerTemplateProblem(template.node);
        if (problem) {
            if (!this._startPointWarned) {
                this._startPointWarned = true;
                Logger.warn(`Start Point '${this.name}' makes no player: ${problem}.`, 'Scene');
            }
            return null;
        }
        const flat = scene.dimension === '2D';
        const p = this.worldPosition;
        const yaw = flat ? 0 : this.spawnYaw;
        if (!flat) this._warnIfBlocked(scene, template!.node, template!.name, yaw);
        const useDerived = derivedIds && !scene.getNodeById(this._derivedId(rootIdOf(template!.node)));
        const made = scene.instantiate(template!.id, {
            position: [p[0], p[1], p[2]],
            ...(flat ? {} : { rotation: [0, yaw, 0] }),
            ...(useDerived ? { idFrom: (oldId: string) => this._derivedId(oldId) } : {}),
        });
        if (!made) return null;
        // An instantiate into a scene that has not started attaches without settling which of its nodes start
        // asleep; a dormant child of the template must stay so.
        made.applySpawnRules();
        this._startPointCopy = made;
        this._takeTheView(made);
        return made;
    }

    /** The copy's first active camera becomes the scene's, unless one is claimed already. */
    private _takeTheView(copy: Node): void {
        const scene = this._scene;
        if (!scene || scene.pinnedCamera) return;
        const find = (n: Node): Node | null => {
            if (isCameraType(n.nodeType) && (n as CameraNode).active && !(n as CameraNode).output) return n;
            for (const c of n.children) { const hit = find(c); if (hit) return hit; }
            return null;
        };
        const camera = find(copy);
        if (camera) scene.setActiveCamera(camera as CameraNode);
    }

    private _warnIfBlocked(scene: Scene, templateNode: unknown, templateName: string, yaw: number): void {
        const footprint = templateFootprint(templateNode);
        if (!footprint) return;
        const result = spawnClearance(footprint, { position: this.worldPosition, yawDeg: yaw },
            spawnWorldOf(scene, (n) => n === this || n === this._startPointCopy));
        if (!result.clear)
            Logger.warn(`Start Point '${this.name}': '${templateName}' starts inside '${result.blockedBy}'; spawned anyway.`, 'Scene');
    }

    protected _serializePayload(): any {
        return { startPoint: { templateId: this.templateId } };
    }

    public static parse(parent: Node, json: any) {
        const node = new StartPointNode(json.name, json.id);
        const id = readStartPointPayload(json)?.templateId;
        node.templateId = typeof id === 'string' && id ? id : null;
        Node.finishParse(node, parent, json);
    }
}

function rootIdOf(templateNode: any): string {
    return typeof templateNode?.id === 'string' ? templateNode.id : '';
}

/** Whether a scene makes players: one that runs (Play, a published application), never one being edited. */
function startPointsRun(scene: Scene | null | undefined): boolean {
    return !!scene && scene.spawnRulesEnabled !== false && !CleoEngine.authoringMode;
}

/**
 * The start of a scene's players: every awake Start Point makes (or adopts) its player, in tree order. Called by
 * Scene.start after dormant nodes are settled and before any handler runs, so the copies join the construct,
 * spawn and start passes like placed nodes and every script's `@find` sees them.
 */
export function spawnScenePlayers(scene: Scene): void {
    if (!startPointsRun(scene)) return;
    const spawns: StartPointNode[] = [];
    const visit = (n: Node): void => {
        if (!n.spawned) return;
        if (n instanceof StartPointNode) spawns.push(n);
        for (const c of n.children) visit(c);
    };
    visit(scene.root);
    for (const spawn of spawns) spawn._spawnAtStart();
}
