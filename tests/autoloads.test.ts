import { describe, it, expect, afterEach, vi } from 'vitest';
import { Node } from '../src/core/scene/nodes/node';
import { Scene } from '../src/core/scene/scene';
import { registerTemplates } from '../src/core/scene/templates';
import { bringAutoloads, clearAutoloads, hasAutoloads, autoloadNode, autoloadNodes } from '../src/core/scene/autoloads';
import { App } from '../src/core/app';
import { stableHexId } from '../src/core/math';
import { Logger } from '../src/core/logger';
import '../src/cleo';

// Autoloads: templates an application makes once, when it starts, and carries alive into every scene after. The same
// nodes move: their state, timers and input routing with them, and they neither start nor spawn again.

const music = { id: 'tpl-music', name: 'Music', node: { id: 'm-root', name: 'Music', type: 'node', children: [
    { id: 'm-deck', name: 'Deck', type: 'node', children: [] },
] } };
const quests = { id: 'tpl-quests', name: 'Quest Log', node: { id: 'q-root', name: 'Quest Log', type: 'node', children: [] } };

afterEach(() => clearAutoloads());

describe('autoloads', () => {
    it('the first scene makes one copy of each, in order, on ids derived from its template', () => {
        registerTemplates([music, quests] as any);
        const scene = new Scene();
        try {
            bringAutoloads(scene, null, ['tpl-quests', 'Music', 'tpl-quests']);
            expect(hasAutoloads()).toBe(true);
            expect(autoloadNodes().map(n => n.name)).toEqual(['Quest Log', 'Music']);
            const m = autoloadNode('Music')!;
            expect(m.parent).toBe(scene.root);
            expect(m.id).toBe(stableHexId('autoload/tpl-music/m-root'));
            expect(m.children[0].id).toBe(stableHexId('autoload/tpl-music/m-deck'));
            expect(App.autoload('tpl-quests')).toBe(autoloadNode('Quest Log'));
        } finally { scene.dispose(); }
    });

    it('a scene switch carries the same nodes alive: state, timers, no second start', () => {
        registerTemplates([music] as any);
        const first = new Scene(), second = new Scene();
        try {
            bringAutoloads(first, null, ['Music']);
            const node = autoloadNode('Music') as Node & { track?: string; starts?: number };
            node.starts = 0;
            node.onStart = () => { node.starts!++; };
            first.start();
            node.track = 'Combat';
            const fired: string[] = [];
            node.after(0.01, () => fired.push('fade'));

            // The host builds the next scene, hands it the autoloads, then disposes the one it left.
            bringAutoloads(second, first, ['Music']);
            first.dispose();
            expect(autoloadNode('Music')).toBe(node);
            expect(node.scene).toBe(second);
            expect(node.track).toBe('Combat');
            second.start();
            expect(node.starts).toBe(1);
            second.update(1 / 60, 0, false);
            expect(fired).toEqual(['fade']);
        } finally { second.dispose(); }
    });

    it('a missing template is reported and skipped; one a script removed is gone after the next switch', () => {
        registerTemplates([music] as any);
        const warn = vi.spyOn(Logger, 'warn').mockImplementation(() => {});
        const first = new Scene(), second = new Scene();
        try {
            bringAutoloads(first, null, ['Nope', 'Music']);
            expect(warn.mock.calls.some(c => String(c[0]).includes('"Nope"'))).toBe(true);
            first.start();
            autoloadNode('Music')!.remove();
            first.update(1 / 60, 0, false);
            bringAutoloads(second, first, ['Music']);
            expect(autoloadNodes()).toEqual([]);
        } finally { first.dispose(); second.dispose(); warn.mockRestore(); }
    });
});
