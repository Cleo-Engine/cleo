import { describe, it, expect, afterEach } from 'vitest';
import './helpers/features';
import { Node } from '../src/core/scene/nodes/node';
import { UIPanelNode } from '../src/core/scene/nodes/ui/uiContainers';
import { UITextNode, UIImageNode } from '../src/core/scene/nodes/ui/uiContent';
import { UIButtonNode } from '../src/core/scene/nodes/ui/uiWidgets';
import { parseNodeJson } from '../src/core/scene/nodes/parseNodeJson';
import { resolveUIStyle, setUITheme, uiThemeVersion } from '../src/core/scene/nodes/ui/uiTheme';

// Round 6: a style is authored once in the project's theme and every element pointing at it follows, unless it sets a
// value itself; tokens, building on another style, per-state blocks; and the box looks (gradient, corners, shadow).

afterEach(() => setUITheme(null));

const THEME = {
    tokens: { accent: [0.5, 0.2, 1, 1], gap: 12 },
    styles: {
        Base: { borderRadius: 8, padding: [10, 10, 10, 10], tint: [0.1, 0.1, 0.1, 1] },
        Primary: { extends: 'Base', tint: '$accent', states: { hover: { tint: [1, 1, 1, 1] } }, transition: 0.2, sounds: { press: 'click' } },
        Title: { textColor: [1, 0.8, 0, 1], fontSize: 32 },
    },
};

describe('the UI theme', () => {
    it('resolves a style through what it builds on and its tokens', () => {
        setUITheme(THEME);
        const s = resolveUIStyle('Primary')!;
        expect(s.base.tint).toEqual([0.5, 0.2, 1, 1]);
        expect(s.base.borderRadius).toBe(8);
        expect(s.states.hover?.tint).toEqual([1, 1, 1, 1]);
        expect(s.transition).toBe(0.2);
        expect(s.sounds.press).toBe('click');
        expect(resolveUIStyle('Nope')).toBeNull();
    });

    it('survives a loop of styles building on each other', () => {
        setUITheme({ styles: { A: { extends: 'B', opacity: 0.5 }, B: { extends: 'A' } } });
        expect(resolveUIStyle('A')!.base.opacity).toBe(0.5);
    });

    it('moves its version on every new theme', () => {
        const v = uiThemeVersion();
        setUITheme(THEME);
        expect(uiThemeVersion()).toBe(v + 1);
    });
});

describe('a styled element', () => {
    it('shows its style\'s values, its own where it sets them, and its state\'s while in it', () => {
        setUITheme(THEME);
        const b = new UIButtonNode('Play');
        b.style = 'Primary';
        expect(b.tint).toEqual([0.5, 0.2, 1, 1]);
        expect(b.borderRadius).toBe(8);
        expect(b.effectivePadding).toEqual([10, 10, 10, 10]);
        b.borderRadius = 3;
        expect(b.isStyleOverridden('borderRadius')).toBe(true);
        expect(b.borderRadius).toBe(3);
        b.setPointerState(true, false);
        expect(b.look().tint).toEqual([1, 1, 1, 1]);
        b.resetStyleOverride('borderRadius');
        expect(b.borderRadius).toBe(8);
        expect(b.styleBehaviour.sounds.press).toBe('click');
    });

    it('reads a Text\'s colour and font from its style', () => {
        setUITheme(THEME);
        const t = new UITextNode('Heading');
        t.style = 'Title';
        expect(t.tint).toEqual([1, 0.8, 0, 1]);
        expect(t.fontSize).toBe(32);
        t.tint = [1, 0, 0, 1];
        expect(t.isStyleOverridden('textColor')).toBe(true);
    });

    it('keeps its own values out of the way of an element without a style', () => {
        setUITheme(THEME);
        const p = new UIPanelNode('p');
        p.borderRadius = 4;
        expect(p.styleOverrides).toEqual([]);
        expect(p.borderRadius).toBe(4);
    });

    it('saves its style, its overrides and its box looks, and only what is set', async () => {
        const p = new UIPanelNode('card');
        expect((await p.serialize()).ui.box).toBeUndefined();
        p.style = 'Base';
        p.opacity = 0.5;
        p.gradientColor = [0, 0, 1, 1];
        p.gradientAngle = 90;
        p.cornerRadii = [1, 2, 3, 4];
        p.shadowColor = [0, 0, 0, 0.5];
        p.shadowBlur = 12;
        const json = await p.serialize();
        expect(json.ui.style).toBe('Base');
        expect(json.ui.styleOverrides).toEqual(expect.arrayContaining(['opacity', 'gradientColor', 'cornerRadii', 'shadowColor']));
        const parent = new Node('parent');
        parseNodeJson(parent, json);
        const back = parent.children[0] as UIPanelNode;
        expect(back.style).toBe('Base');
        expect(back.isStyleOverridden('opacity')).toBe(true);
        expect(back.gradientAngle).toBe(90);
        expect(back.cornerRadii).toEqual([1, 2, 3, 4]);
        expect(back.shadowBlur).toBe(12);
    });

    it('slices an image and saves the borders only when set', async () => {
        const img = new UIImageNode('frame');
        expect((await img.serialize()).ui.slice).toBeUndefined();
        img.slice = [8, 8, 8, 8];
        const parent = new Node('parent');
        parseNodeJson(parent, await img.serialize());
        expect((parent.children[0] as UIImageNode).slice).toEqual([8, 8, 8, 8]);
    });
});
