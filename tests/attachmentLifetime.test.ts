import { describe, expect, it, vi } from 'vitest';
import './helpers/features';
import { CleoEngine } from '../src/core/engine';
import { ResourceScope } from '../src/core/resourceScope';
import { Scene } from '../src/core/scene/scene';
import { Events } from '../src/core/events/hub';
import { setDataSourceConfig } from '../src/core/data/dataConfig';
import { Data } from '../src/modules/data/api';

describe('attachment resources', () => {
    it('cancels before unwinding, releases early and handles re-entry and late registration', () => {
        const scope = new ResourceScope(), calls: string[] = [];
        scope.signal.addEventListener('abort', () => calls.push('abort'));
        const early = scope.own(() => calls.push('early'));
        scope.own(() => calls.push('first'));
        scope.own(() => { scope.close(); calls.push('last'); });
        early();
        scope.close();
        early();
        scope.close();
        scope.own(() => calls.push('late'));
        expect(calls).toEqual(['early', 'abort', 'last', 'first', 'late']);
    });

    it('stops script data subscriptions and drops queued records even during a switch inside a flush', () => {
        const engine = new CleoEngine({ headless: true });
        const a = new Scene(), b = new Scene();
        setDataSourceConfig([{ id: 'p', name: 'Feed', transport: 'page', key: 'id' }]);
        try {
            engine.setScene(a);
            const heard = vi.fn();
            const off = Data.on('Feed', () => {
                engine.setScene(b);
                Data.on('Feed', heard);
            });
            const release = Data.hold('Feed');
            Data.push('Feed', [{ id: 'a' }, { id: 'old' }]);
            Events.flush();
            expect(engine.scene).toBe(b);
            expect(heard).not.toHaveBeenCalled();
            off();
            release();
            Data.push('Feed', [{ id: 'b' }]);
            Events.flush();
            expect(heard).toHaveBeenCalledOnce();
            engine.releaseScene();
            expect(Events.hasListeners('data:Feed')).toBe(false);
            engine.setScene(a);
            const stop = Data.on('Feed', heard);
            stop();
            expect(Events.hasListeners('data:Feed')).toBe(false);
            Data.on('Feed', heard);
            engine.shutdown();
            expect(Events.hasListeners('data:Feed')).toBe(false);
        } finally {
            engine.shutdown();
            a.dispose();
            b.dispose();
            setDataSourceConfig([]);
        }
    });
});
