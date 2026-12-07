import { describe, it, expect, afterEach, vi } from 'vitest';
import './helpers/features';
import { Scene } from '../src/core/scene/scene';
import { UIRootNode } from '../src/core/scene/nodes/ui/uiRoot';
import { UIPanelNode, UIListNode } from '../src/core/scene/nodes/ui/uiContainers';
import { UITextNode } from '../src/core/scene/nodes/ui/uiContent';
import { clearUIAnimations, setUIReducedMotion, stepUIAnimations } from '../src/core/scene/nodes/ui/uiAnimate';
import { registerTemplates, clearTemplates } from '../src/core/scene/templates';
import { attachScriptFactory } from '../src/core/scene/nodes/nodeScripting';
import { compileScript } from '../src/core/scripting/scriptRuntime';
import { easeUI } from '../src/core/math';
import { getChannel, UI_CHANNEL } from '../src/core/events/hub';
import '../src/cleo';
import { Logger } from '../src/core/logger';

// Round 7: UI animations on the real clock, @bind writing a script's field into the UI, Lists made from a template and
// reused, and the selection following the focus.

const scenes: Scene[] = [];
afterEach(() => { for (const s of scenes.splice(0)) s.dispose(); clearUIAnimations(); setUIReducedMotion(false); clearTemplates(); });

function canvas() {
    const scene = new Scene();
    scenes.push(scene);
    scene.setUIViewport(1920, 1080, 1);
    const root = new UIRootNode('HUD');
    scene.addNode(root);
    return { scene, root };
}

describe('easing', () => {
    it('starts at 0 and lands on 1, overshooting only where it says so', () => {
        for (const e of ['linear', 'easeOutCubic', 'easeInOutCubic', 'easeOutBack', 'easeOutElastic'] as const) {
            expect(easeUI(e, 0)).toBeCloseTo(0);
            expect(easeUI(e, 1)).toBeCloseTo(1);
        }
        expect(Math.max(...[0.6, 0.7, 0.8].map(t => easeUI('easeOutBack', t)))).toBeGreaterThan(1);
    });
});

describe('animate', () => {
    it('eases values over the seconds asked and resolves when it lands', async () => {
        const { scene, root } = canvas();
        const p = new UIPanelNode('p');
        root.addChild(p);
        p.opacity = 0;
        const done = p.animate({ opacity: 1, position: [100, 0] }, 1, 'linear');
        stepUIAnimations(scene, 0.5);
        expect(p.opacity).toBeCloseTo(0.5);
        expect(p.offsetMin[0]).toBeCloseTo(50);
        expect(p.animating).toBe(true);
        stepUIAnimations(scene, 0.6);
        expect(await done).toBe(true);
        expect(p.opacity).toBe(1);
        expect(p.offsetMin[0]).toBe(100);
        // The size is kept: a slide moves both offsets.
        expect(p.offsetMax[0] - p.offsetMin[0]).toBe(100);
    });

    it('lets a new animation of the same value take over, and lands at once with reduced motion', async () => {
        const { scene, root } = canvas();
        const p = new UIPanelNode('p');
        root.addChild(p);
        const first = p.animate({ opacity: 0 }, 1);
        const second = p.animate({ opacity: 0.5 }, 1);
        expect(await first).toBe(false);
        setUIReducedMotion(true);
        stepUIAnimations(scene, 0.01);
        expect(await second).toBe(true);
        expect(p.opacity).toBe(0.5);
    });
});

describe('@bind', () => {
    it('writes a field into a UI element as the node spawns and whenever it changes', () => {
        const { scene, root } = canvas();
        const label = new UITextNode('Score');
        root.addChild(label);
        attachScriptFactory(root, compileScript(`
            import { UIRootNode } from 'cleo'
            import { bind } from 'cleo/decorators'
            export default class Hud extends UIRootNode {
              @bind('Score', 'text', 'Score: {}') score = 3
            }`));
        scene.start();
        expect(label.text).toBe('Score: 3');
        (root as any).score = 10;
        expect(label.text).toBe('Score: 10');
    });

    it('says once when its path leads nowhere', () => {
        const warn = vi.spyOn(Logger, 'warn').mockImplementation(() => {});
        const { scene, root } = canvas();
        attachScriptFactory(root, compileScript(`
            import { UIRootNode } from 'cleo'
            import { bind } from 'cleo/decorators'
            export default class Hud extends UIRootNode { @bind('Gone') hp = 1 }`));
        scene.start();
        expect(warn.mock.calls.some(c => String(c[0]).includes(`@bind('Gone')`))).toBe(true);
    });
});

describe('a List', () => {
    async function list() {
        const c = canvas();
        const entry = new UIPanelNode('Entry');
        entry.setRect(0, 0, 300, 40);
        const text = new UITextNode('Text');
        entry.addChild(text);
        registerTemplates([{ id: 'entry', name: 'Entry', node: JSON.parse(JSON.stringify(await entry.serialize())) }]);
        const l = new UIListNode('Saves');
        l.itemTemplate = 'Entry';
        l.setRect(0, 0, 300, 100);
        l.gap = 10;
        c.root.addChild(l);
        return { ...c, list: l };
    }

    it('makes an entry per item from its template, fills it, and lays them out down a scroll', async () => {
        const { scene, list: l } = await list();
        l.setItems(['One', 'Two', 'Three']);
        scene.update(1 / 60, 0, false);
        expect(l.entries.length).toBe(3);
        expect((l.entryAt(1)!.find('Text') as UITextNode).text).toBe('Two');
        expect(l.entryAt(2)!.rect.y).toBe(100);
        expect(l.maxScroll[1]).toBe(40);
    });

    it('reuses its entries as the items change, and makes or drops only the difference', async () => {
        const { list: l } = await list();
        l.setItems(['a', 'b', 'c']);
        const first = l.entryAt(0);
        l.setItems(['x', 'y'], (entry, item) => { (entry.find('Text') as UITextNode).text = `<${item}>`; });
        expect(l.entries.length).toBe(2);
        expect(l.entryAt(0)).toBe(first);
        expect((l.entryAt(1)!.find('Text') as UITextNode).text).toBe('<y>');
    });

    it('sends ui:Selected as a script selects an item', async () => {
        const { list: l } = await list();
        l.setItems(['a', 'b']);
        const heard: unknown[][] = [];
        const off = getChannel(UI_CHANNEL).on('Selected', (...args: unknown[]) => { heard.push(args); });
        l.select(1);
        expect(l.selectedIndex).toBe(1);
        expect(heard[0]?.slice(1)).toEqual([1, 'b']);
        off?.();
    });
});

