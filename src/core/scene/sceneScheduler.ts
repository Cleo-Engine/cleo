import type { Node } from './nodes/node';
import { logScriptError } from '../scripting/scriptErrors';

interface Timer {
    readonly node: Node;
    readonly callback: () => void;
    readonly interval: number | null;
    remaining: number;
    owner: SceneScheduler | null;
}

/** Scene time, advanced once per update. A timer follows its node through an autoload transfer. */
export class SceneScheduler {
    private readonly timers = new Set<Timer>();

    public schedule(node: Node, seconds: number, repeat: boolean, callback: () => void): () => void {
        const remaining = Math.max(repeat ? 0.0001 : 0, seconds);
        const timer: Timer = { node, callback, remaining, interval: repeat ? remaining : null, owner: this };
        this.timers.add(timer);
        return () => timer.owner?.remove(timer);
    }

    private remove(timer: Timer): void {
        this.timers.delete(timer);
        timer.owner = null;
    }

    public cancel(node: Node): void {
        for (const timer of this.timers) if (timer.node === node) this.remove(timer);
    }

    public clear(): void {
        for (const timer of this.timers) timer.owner = null;
        this.timers.clear();
    }

    public transfer(nodes: ReadonlySet<Node>, to: SceneScheduler): void {
        if (to === this) return;
        for (const timer of this.timers) {
            if (!nodes.has(timer.node)) continue;
            this.timers.delete(timer);
            timer.owner = to;
            to.timers.add(timer);
        }
    }

    public update(delta: number, runs: ((node: Node) => boolean) | null): void {
        // Set iteration keeps insertion order and skips timers cancelled or transferred mid-tick.
        for (const timer of this.timers) {
            if (runs && !runs(timer.node)) continue;
            timer.remaining -= delta;
            if (timer.remaining > 0) continue;

            // Advance before calling out so a callback can move or cancel its own timer.
            // Repeats fire at most once per update and carry any overshoot to the next one.
            if (timer.interval === null) this.remove(timer);
            else timer.remaining += timer.interval;
            try { timer.callback(); }
            catch (error) { logScriptError(`Error in a scheduled timer for node ${timer.node.name}`, error, 'Script'); }
        }
    }
}
