import { describe, it, expect, vi } from 'vitest';
import { Scene } from '../src/core/scene/scene';
import { Node } from '../src/core/scene/nodes/node';

describe('SceneScheduler via node timers', () => {
    it('keeps order, carries overshoot and allows cancellation inside callbacks', () => {
        const scene = new Scene(), n = new Node('Timer');
        scene.addNode(n);
        scene.start();
        const fired: string[] = [];
        try {
            const cancel = n.every(1, () => {
                fired.push('repeat');
                if (fired.length > 1) cancel();
            });
            const stop = n.every(0, () => { fired.push('once'); stop(); });
            n.after(1, () => fired.push('after'));
            scene.update(1.75, 0, false);
            expect(fired).toEqual(['repeat', 'once', 'after']);
            scene.update(0.25, 0, false);
            scene.update(2, 0, false);
            expect(fired).toEqual(['repeat', 'once', 'after', 'repeat']);
        } finally { scene.dispose(); }
    });

    it('skips the rest of a despawned node’s callbacks in the current tick', () => {
        const scene = new Scene(), n = new Node('Timer');
        scene.addNode(n);
        scene.start();
        const skipped = vi.fn();
        try {
            n.every(0.1, () => n.despawn());
            n.after(0.1, skipped);
            scene.update(0.25, 0, false);
            scene.update(0.25, 0, false);
            expect(skipped).not.toHaveBeenCalled();
        } finally { scene.dispose(); }
    });

    it('moves a repeating timer and pending child timers during a callback, retaining their cancel handles', () => {
        const from = new Scene(), to = new Scene();
        const parent = new Node('Autoload'), child = new Node('Child');
        parent.addChild(child);
        from.addNode(parent);
        from.start();
        const tick = vi.fn(), pending = vi.fn(), cancelled = vi.fn();
        try {
            const stop = parent.every(0.5, () => {
                tick();
                if (parent.scene === from) from._carryNodeTo(parent, to);
            });
            child.after(0.2, pending);
            const cancel = child.after(0.2, cancelled);
            from.update(0.5, 0, false);
            expect(pending).not.toHaveBeenCalled();
            cancel();
            to.start();
            to.update(0.5, 0, false);
            stop();
            from.update(1, 0, false);
            to.update(1, 0, false);
            expect(tick).toHaveBeenCalledTimes(2);
            expect(pending).toHaveBeenCalledOnce();
            expect(cancelled).not.toHaveBeenCalled();
        } finally { from.dispose(); to.dispose(); }
    });
});
