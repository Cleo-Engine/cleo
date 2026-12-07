/**
 * The ORDER of everything drawn over the resolved scene between the opaque world and the particles: the
 * transparent models, the smoke-and-fire volumes among them, and the copies of the scene colour the
 * refracting ones read (render/forwardPass.ts). A pure function of the queue, so it is tested on its own
 * (tests/transparentPlan.test.ts).
 *
 *   - Back to front, by distance from the camera: a transparent model and a FluidVolume are both sorted by
 *     their origin, so glass in front of a smoke volume is drawn over it and glass behind it is drawn under it.
 *     Volumes next to each other in that order are one BATCH: traced, resolved and composited together.
 *   - A refracting draw reads a SNAPSHOT of the scene colour (`_targets.refraction`). It is taken just before
 *     the first draw that reads it, so everything farther away -- other transparents, smoke -- is in it, and
 *     taken again before a later reader when something was drawn since, up to `maxSnapshots` a frame (each
 *     costs a copy of the screen). After that the last one is read: glass seen through glass beyond the cap
 *     shows the scene as it was at the last copy.
 *   - A refracting model drawn BACK FACES FIRST is two steps with a snapshot between them, so its front faces
 *     refract its own far side. Without refraction the two halves are one model draw (ForwardPass draws them).
 */

/** One transparent model as the plan sees it. */
export interface PlanItem {
    /** Squared distance from the camera (any monotonic distance will do, but the same one as the volumes'). */
    readonly distance: number;
    /** Reads the scene colour snapshot: refraction, or a custom material's `u_sceneColor`. */
    readonly readsSceneColor?: boolean;
    /** Reads it blurred: the snapshot needs its mips. */
    readonly blurs?: boolean;
    /** Draws its back faces before its front faces (the Back faces first extra). */
    readonly backFacesFirst?: boolean;
}

/** One smoke-and-fire volume as the plan sees it. */
export interface PlanVolume {
    readonly distance: number;
}

/** Which faces a draw step draws: both (the model as it is), or one half of a back-faces-first model. */
export type PlanFaces = 'both' | 'back' | 'front';

export type TransparentStep =
    /** Draw transparent items [from, to) in one pass. */
    | { readonly kind: 'draw'; readonly from: number; readonly to: number; readonly faces: PlanFaces }
    /** Trace, resolve and composite these volumes (indices into the volume list, far to near). */
    | { readonly kind: 'fluids'; readonly volumes: readonly number[] }
    /** Copy the scene colour for the readers that follow; with its mips when one of them blurs. */
    | { readonly kind: 'snapshot'; readonly mips: boolean };

/** How many scene-colour copies a frame takes at most. */
export const MAX_SCENE_SNAPSHOTS = 4;

/**
 * The steps that draw `items` and `volumes` back to front. Both lists must already be sorted far to near
 * (descending `distance`); a volume at exactly an item's distance is drawn first (it sits behind).
 */
export function planTransparentSteps(items: readonly PlanItem[], volumes: readonly PlanVolume[],
                                     maxSnapshots = MAX_SCENE_SNAPSHOTS): TransparentStep[] {
    const steps: TransparentStep[] = [];
    let snapshots = 0;
    /** Something was drawn since the last snapshot (or there is none yet). */
    let dirty = true;
    /** The open run of plain draws, [runFrom, i). */
    let runFrom = -1;
    const closeRun = (to: number) => {
        if (runFrom >= 0 && to > runFrom) steps.push({ kind: 'draw', from: runFrom, to, faces: 'both' });
        runFrom = -1;
    };
    /** A copy before item `i` if it reads one and needs a fresh one; whether a copy was planned. */
    const snapshotFor = (i: number): void => {
        if (!dirty || snapshots >= maxSnapshots) return;
        steps.push({ kind: 'snapshot', mips: blursBeforeNextCopy(items, i) });
        snapshots++;
        dirty = false;
    };

    let v = 0;
    for (let i = 0; i < items.length; i++) {
        const item = items[i];
        // The volumes behind this item, together, before it.
        if (v < volumes.length && volumes[v].distance >= item.distance) {
            closeRun(i);
            const batch: number[] = [];
            while (v < volumes.length && volumes[v].distance >= item.distance) batch.push(v++);
            steps.push({ kind: 'fluids', volumes: batch });
            dirty = true;
        }
        if (item.readsSceneColor) {
            closeRun(i);
            if (item.backFacesFirst) {
                snapshotFor(i);
                steps.push({ kind: 'draw', from: i, to: i + 1, faces: 'back' });
                dirty = true;
                snapshotFor(i);
                steps.push({ kind: 'draw', from: i, to: i + 1, faces: 'front' });
            } else {
                snapshotFor(i);
                steps.push({ kind: 'draw', from: i, to: i + 1, faces: 'both' });
            }
            dirty = true;
            continue;
        }
        if (runFrom < 0) runFrom = i;
        dirty = true;
    }
    closeRun(items.length);
    if (v < volumes.length) {
        const batch: number[] = [];
        while (v < volumes.length) batch.push(v++);
        steps.push({ kind: 'fluids', volumes: batch });
    }
    return steps;
}

/** Whether a reader from item `i` on, before the snapshot after it would be taken, blurs what it reads. */
function blursBeforeNextCopy(items: readonly PlanItem[], i: number): boolean {
    // Conservative: any reader from here on. A snapshot is cheap to mip next to the copy it follows.
    for (let k = i; k < items.length; k++) if (items[k].readsSceneColor && items[k].blurs) return true;
    return false;
}
