import { describe, it, expect, afterEach } from 'vitest';
import './helpers/features';
import { Scene } from '../src/core/scene/scene';
import { Node } from '../src/core/scene/nodes/node';
import { UINode } from '../src/core/scene/nodes/ui/uiNode';
import { UIRootNode, setUISafeArea, setUIScale } from '../src/core/scene/nodes/ui/uiRoot';
import { UIPanelNode, UIStackNode, UISpacerNode, UIGridNode, UIScrollNode } from '../src/core/scene/nodes/ui/uiContainers';
import { UIButtonNode, UITextInputNode } from '../src/core/scene/nodes/ui/uiWidgets';
import { focusUINode } from '../src/core/scene/nodes/ui/uiFocus';

// Round 4's layout: Columns and Rows that grow, shrink, wrap and hug; Grids; Scrolls; visibility kept per element; a
// Canvas inside the safe area and at the player's UI scale.

const scenes: Scene[] = [];
afterEach(() => { for (const s of scenes.splice(0)) s.dispose(); setUISafeArea(0, 0, 0, 0); setUIScale(1); });

function canvas() {
    const scene = new Scene();
    scenes.push(scene);
    scene.setUIViewport(1920, 1080, 1);
    const root = new UIRootNode('HUD');
    scene.addNode(root);
    return { scene, root, solve: () => scene.update(1 / 60, 0, false) };
}

const box = (w: number, h: number, name = 'b'): UIPanelNode => { const p = new UIPanelNode(name); p.setRect(0, 0, w, h); return p; };
const rectOf = (n: UINode) => [n.rect.x, n.rect.y, n.rect.width, n.rect.height].map(v => Math.round(v * 100) / 100);

describe('a Column or Row', () => {
    it('grows a child into the free space, keeps margins and places each across by its own alignment', () => {
        const { root, solve } = canvas();
        const row = new UIStackNode('row', 'row');
        row.setRect(0, 0, 500, 100);
        row.gap = 0;
        row.align = 'start';
        const a = box(100, 40, 'a'); a.grow = 1; a.margin = [10, 0, 10, 0];
        const b = box(100, 40, 'b'); b.alignSelf = 'end';
        row.addChild(a); row.addChild(b);
        root.addChild(row);
        solve();
        expect(rectOf(a)).toEqual([10, 0, 380, 40]);
        expect(rectOf(b)).toEqual([400, 60, 100, 40]);
    });

    it('lays its children inside its border and padding', () => {
        const { root, solve } = canvas();
        const col = new UIStackNode('col', 'column');
        col.setRect(0, 0, 200, 200);
        col.padding = [10, 20, 10, 20];
        col.borderWidth = 2;
        const a = box(50, 30);
        col.addChild(a);
        root.addChild(col);
        solve();
        expect(rectOf(a)).toEqual([12, 22, 176, 30]);
    });

    it('wraps children that do not fit onto a new line', () => {
        const { root, solve } = canvas();
        const row = new UIStackNode('tags', 'row');
        row.setRect(0, 0, 250, 200);
        row.gap = 10;
        row.wrap = true;
        row.align = 'start';
        const tags = [box(100, 30), box(100, 30), box(100, 30)];
        for (const t of tags) row.addChild(t);
        root.addChild(row);
        solve();
        expect(rectOf(tags[2])).toEqual([0, 40, 100, 30]);
    });

    it('hugs its children when it fits its content, and a Spacer still takes the free space of its parent', () => {
        const { root, solve } = canvas();
        const col = new UIStackNode('menu', 'column');
        col.sizing = 'content';
        col.gap = 8;
        col.padding = [4, 4, 4, 4];
        col.addChild(box(120, 40));
        col.addChild(box(80, 40));
        root.addChild(col);
        solve();
        expect([col.rect.width, col.rect.height]).toEqual([128, 96]);

        const row = new UIStackNode('bar', 'row');
        row.setRect(0, 200, 300, 40);
        row.gap = 0;
        const left = box(50, 40), right = box(50, 40);
        row.addChild(left); row.addChild(new UISpacerNode('push')); row.addChild(right);
        root.addChild(row);
        solve();
        expect(right.rect.x).toBe(250);
    });

    it('keeps a child placed by its own anchors out of the flow', () => {
        const { root, solve } = canvas();
        const col = new UIStackNode('list', 'column');
        col.setRect(0, 0, 200, 200);
        const badge = box(20, 20, 'badge');
        badge.ignoreLayout = true;
        badge.setAnchor(1, 0);
        badge.setRect(-20, 0, 20, 20);
        const item = box(200, 30, 'item');
        col.addChild(badge); col.addChild(item);
        root.addChild(col);
        solve();
        expect(rectOf(badge)).toEqual([180, 0, 20, 20]);
        expect(item.rect.y).toBe(0);
    });
});

describe('a Grid', () => {
    it('puts its children in cells, as many across as fit, and hugs its rows', () => {
        const { root, solve } = canvas();
        const grid = new UIGridNode('inventory');
        grid.setRect(0, 0, 230, 0);
        grid.sizing = 'content';
        grid.cellSize = [50, 50];
        grid.spacing = [10, 10];
        const cells = Array.from({ length: 5 }, (_, i) => box(1, 1, `slot ${i}`));
        for (const c of cells) grid.addChild(c);
        root.addChild(grid);
        solve();
        expect(rectOf(cells[3])).toEqual([180, 0, 50, 50]);
        expect(rectOf(cells[4])).toEqual([0, 60, 50, 50]);
        expect(grid.rect.height).toBe(110);
    });
});

describe('a Scroll', () => {
    function list() {
        const c = canvas();
        const scroll = new UIScrollNode('list');
        scroll.setRect(100, 100, 200, 100);
        const col = new UIStackNode('items', 'column');
        col.sizing = 'content';
        col.gap = 0;
        const items = Array.from({ length: 10 }, (_, i) => box(200, 30, `item ${i}`));
        for (const it of items) col.addChild(it);
        scroll.addChild(col);
        c.root.addChild(scroll);
        c.solve();
        return { ...c, scroll, items };
    }

    it('measures its content and scrolls within it, its children drawn from its own corner', () => {
        const { scroll, items, solve } = list();
        expect(scroll.contentSize[1]).toBe(300);
        expect(scroll.maxScroll).toEqual([0, 200]);
        scroll.scrollBy(0, 500);
        expect(scroll.scroll).toEqual([0, 200]);
        solve();
        expect(items[9].rect.y).toBe(100 + 270 - 200);
        expect((items[0].parent as UINode).localRect.y).toBe(-200);
    });

    it('brings a focused element into view', () => {
        const { scene, scroll, items, solve } = list();
        const screen = new UIRootNode('Menu');
        scene.addNode(screen);
        const button = new UIButtonNode('Far');
        button.interactive = true;
        button.setRect(0, 0, 200, 30);
        (items[8] as Node).addChild(button);
        solve();
        scroll.scrollIntoView(button);
        expect(scroll.scroll[1]).toBe(170);
        void focusUINode;
    });
});

describe('visibility', () => {
    it('keeps a hidden child hidden when its panel is hidden and shown again', () => {
        const { root, solve } = canvas();
        const panel = box(100, 100, 'panel');
        const tip = box(10, 10, 'tip');
        tip.visible = false;
        const text = new UITextInputNode('field');
        panel.addChild(tip); panel.addChild(text);
        root.addChild(panel);
        panel.visible = false;
        solve();
        expect(text.visible).toBe(true);
        expect(text.resolvedVisible).toBe(false);
        panel.visible = true;
        solve();
        expect(tip.visible).toBe(false);
        expect(text.resolvedVisible).toBe(true);
    });

    it('saves a hidden child as hidden on its own account, and loads one hidden only with its panel visible', async () => {
        const scene = new Scene();
        const menu = new UIRootNode('Menu');
        const panel = box(100, 100, 'panel');
        const tip = box(10, 10, 'tip');
        panel.addChild(tip);
        menu.addChild(panel);
        scene.addNode(menu);
        menu.visible = false;
        tip.visible = false;
        const json = await menu.serialize();
        expect(json.ui.ownVisibility).toBe(true);
        expect(json.children[0].ui.ownVisibility).toBeUndefined();
        expect(json.children[0].children[0].ui.ownVisibility).toBe(true);
        // As saved now: the tip stays hidden when the menu is shown.
        const now = new Scene();
        now.parse({ scene: { name: 'root', type: 'node', children: [json] } }, true);
        const tipNow = now.findNode('tip')!;
        expect([now.findNode('Menu')!.visible, now.findNode('panel')!.visible, tipNow.visible]).toEqual([false, true, false]);
        // As a menu was saved before each element kept its own: hiding it had hidden everything in it, so all of it
        // is marked hidden, and showing it showed them all. It loads that way: the menu hidden, what is in it visible.
        const strip = (j: any): any => ({ ...j, ui: { ...j.ui, ownVisibility: undefined }, visible: false, children: (j.children ?? []).map(strip) });
        const before = new Scene();
        before.parse({ scene: { name: 'root', type: 'node', children: [strip(json)] } }, true);
        expect([before.findNode('Menu')!.visible, before.findNode('panel')!.visible, before.findNode('tip')!.visible]).toEqual([false, true, true]);
        scene.dispose(); now.dispose(); before.dispose();
    });
});

describe('the screen', () => {
    it('lays a Canvas out inside the safe area when it asks, and at the player\'s UI scale', () => {
        const { root, solve } = canvas();
        root.scaleMode = 'constantPixel';
        setUISafeArea(0, 40, 0, 20);
        solve();
        expect(root.rect.height).toBe(1080);
        root.respectSafeArea = true;
        solve();
        expect(root.rect.height).toBe(1020);
        expect(root.screenRect.y).toBe(40);
        setUIScale(2);
        solve();
        expect(root.scaleFactor).toBe(2);
        // Half as many reference pixels, drawn twice the size: the same screen area.
        expect(root.rect.height).toBe(510);
        expect(root.screenRect.height).toBe(1020);
    });
});
