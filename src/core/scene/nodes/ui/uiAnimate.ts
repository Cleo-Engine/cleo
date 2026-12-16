import { easeUI, type UIEasing } from "../../../math";
import type { Scene } from "../../scene";
import type { UIColor, UINode } from "./uiNode";

/**
 * UI animations: a node's look and place eased from what they are to what a script asks, over engine time
 * (`node.animate({ opacity: 0 }, 0.25)`). The UI feature steps them every frame after the layout pass, while the
 * application runs and while it is paused (a menu fades in over a paused application), on the real clock. With the
 * player's reduced motion setting (`UI.reducedMotion`) every animation lands at once.
 */

/** What an animation can move. Numbers and number tuples, eased value by value. */
export interface UIAnimateTarget {
    opacity?: number;
    tint?: UIColor;
    offsetMin?: [number, number];
    offsetMax?: [number, number];
    /** Moves both offsets by the same amount, keeping the size: a slide. */
    position?: [number, number];
    scale2d?: [number, number];
    rotationDeg?: number;
    borderColor?: UIColor;
    gradientColor?: UIColor;
}

export interface UIAnimateOptions {
    /** Seconds it takes. Default 0.25. */
    seconds?: number;
    easing?: UIEasing;
    /** Seconds before it starts. */
    delay?: number;
}

type Key = keyof UIAnimateTarget;
const KEYS: readonly Key[] = ['opacity', 'tint', 'offsetMin', 'offsetMax', 'position', 'scale2d', 'rotationDeg', 'borderColor', 'gradientColor'];

interface Running {
    node: UINode;
    from: Partial<Record<Key, number | number[]>>;
    to: Partial<Record<Key, number | number[]>>;
    elapsed: number;
    seconds: number;
    delay: number;
    easing: UIEasing;
    resolve: (finished: boolean) => void;
}

const running = new Map<UINode, Running[]>();
let reducedMotion = false;

/** The player's reduced motion setting: animations land at once. */
export function setUIReducedMotion(on: boolean): void { reducedMotion = !!on; }
export function uiReducedMotion(): boolean { return reducedMotion; }

const lerpValue = (a: number | number[], b: number | number[], k: number): number | number[] =>
    Array.isArray(a) && Array.isArray(b) ? a.map((v, i) => v + ((b[i] ?? v) - v) * k) : (a as number) + ((b as number) - (a as number)) * k;

function current(node: UINode, key: Key): number | number[] {
    if (key === 'position') return [...node.offsetMin];
    const v = (node as unknown as Record<string, unknown>)[key];
    return Array.isArray(v) ? [...v] as number[] : v as number;
}

function write(node: UINode, key: Key, value: number | number[], from: Running['from']): void {
    if (key === 'position') {
        // A slide: the offsets move by how far the position has gone from where it began.
        const start = from.position as number[];
        const p = value as number[];
        const dx = p[0] - start[0], dy = p[1] - start[1];
        const min = from.offsetMin as number[] | undefined ?? start;
        const max = from.offsetMax as number[] | undefined ?? [...node.offsetMax];
        node.offsetMin = [min[0] + dx, min[1] + dy];
        node.offsetMax = [max[0] + dx, max[1] + dy];
        return;
    }
    (node as unknown as Record<string, unknown>)[key] = Array.isArray(value) ? [...value] : value;
}

/**
 * Animate `node` toward `target`. An animation already moving one of the same values is stopped there (its promise
 * resolves false). Resolves true when it lands.
 */
export function animateUI(node: UINode, target: UIAnimateTarget, options: UIAnimateOptions = {}): Promise<boolean> {
    const keys = KEYS.filter(k => target[k] !== undefined);
    if (!keys.length) return Promise.resolve(true);
    const list = running.get(node) ?? [];
    for (const r of [...list]) if (keys.some(k => k in r.to || (k === 'position' && ('offsetMin' in r.to || 'offsetMax' in r.to)))) stop(r, false);
    return new Promise<boolean>(resolve => {
        const from: Running['from'] = {};
        const to: Running['to'] = {};
        for (const k of keys) { from[k] = current(node, k); to[k] = target[k] as number | number[]; }
        if (keys.includes('position')) { from.offsetMin = [...node.offsetMin]; from.offsetMax = [...node.offsetMax]; }
        const seconds = Math.max(0, options.seconds ?? 0.25);
        const r: Running = { node, from, to, elapsed: 0, seconds, delay: Math.max(0, options.delay ?? 0), easing: options.easing ?? 'easeOut', resolve };
        const nowList = running.get(node) ?? [];
        nowList.push(r);
        running.set(node, nowList);
        if (reducedMotion || (seconds === 0 && r.delay === 0)) finish(r);
    });
}

function finish(r: Running): void {
    for (const k of Object.keys(r.to) as Key[]) write(r.node, k, r.to[k]!, r.from);
    stop(r, true);
}

function stop(r: Running, finished: boolean): void {
    const list = running.get(r.node);
    if (list) {
        const i = list.indexOf(r);
        if (i >= 0) list.splice(i, 1);
        if (!list.length) running.delete(r.node);
    }
    r.resolve(finished);
}

/** Stop the node's animations where they are (or, with `land`, where they were going). */
export function stopUIAnimations(node: UINode, land = false): void {
    for (const r of [...(running.get(node) ?? [])]) { if (land) finish(r); else stop(r, false); }
}

/** Whether the node is animating. */
export function isUIAnimating(node: UINode): boolean { return (running.get(node)?.length ?? 0) > 0; }

/** One frame of every animation in `scene`, `dt` real seconds. A node gone from the scene stops its own. */
export function stepUIAnimations(scene: Scene, dt: number): void {
    if (!running.size) return;
    for (const [node, list] of [...running]) {
        if (node.scene !== scene) { if (!node.scene) for (const r of [...list]) stop(r, false); continue; }
        for (const r of [...list]) {
            if (reducedMotion) { finish(r); continue; }
            r.elapsed += dt;
            const t = r.elapsed - r.delay;
            if (t < 0) continue;
            if (t >= r.seconds) { finish(r); continue; }
            const k = easeUI(r.easing, r.seconds > 0 ? t / r.seconds : 1);
            for (const key of Object.keys(r.to) as Key[]) {
                if (key === 'offsetMin' && 'position' in r.to) continue;
                write(node, key, lerpValue(r.from[key]!, r.to[key]!, k), r.from);
            }
        }
    }
}

/** Every animation dropped (a new play session). */
export function clearUIAnimations(): void {
    for (const list of [...running.values()]) for (const r of [...list]) stop(r, false);
    running.clear();
}
