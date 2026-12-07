import { FlexItem, FlexSlot, StackJustify, UIAlign, UIRect, flexLayout, gridLayout, setRect } from "../../../uiLayout";
import { Node } from "../node";
import { UINode, numTuple, rgba } from "./uiNode";

/**
 * UI elements that arrange other elements: Panel, Column and Row (a stack), Spacer, Grid and Scroll.
 *
 * The stack and the grid ask their children for flex items and preferred sizes, and a Spacer answers differently, so
 * these stay in one module: split, they would import each other.
 */

const ALIGNS: readonly UIAlign[] = ['start', 'center', 'end', 'stretch'];
const JUSTIFIES: readonly StackJustify[] = ['start', 'center', 'end', 'spaceBetween', 'spaceAround'];

export class UIPanelNode extends UINode {
    constructor(name: string = 'panel', id?: string) {
        super(name, 'uiPanel', id);
        this._tint = rgba(0, 0, 0, 0.4);
    }

    public static parse(parent: Node, json: any): void {
        UINode._parseUI(new UIPanelNode(json.name, json.id), parent, json);
    }
}

/** The children a container lays out: live UI children in tree order, without those placed by their own anchors. */
function flowChildren(node: UINode, out: UINode[]): UINode[] {
    out.length = 0;
    for (const child of node.children)
        if (child instanceof UINode && child.spawned && !child.isTopLevelRoot && !child.ignoreLayout) out.push(child);
    return out;
}

/** Solve the children a container leaves to their own anchors, against its rect, as any parent would. */
function solveOutOfFlow(node: UINode, rect: UIRect, clip: UIRect, opacity: number, visible: boolean, onScreen: boolean,
    origin: { x: number, y: number }, scale: number): void {
    for (const child of node.children)
        if (child instanceof UINode && child.spawned && !child.isTopLevelRoot && child.ignoreLayout)
            child.solveUI(rect, clip, opacity, visible, onScreen, origin, scale);
}

/**
 * A Column or a Row: lays its children out in flow, CSS flexbox's way, instead of by their anchors.
 *
 * Along its main axis each child takes its basis (or its own size), then grows into free space or shrinks out of an
 * overflow by its `grow` and `shrink`, within its min and max sizes, with its margins round it; what is left is spread
 * by `justify`. Across, each sits by its `alignSelf` or the stack's `align`. With `wrap`, children that do not fit
 * start a new line. A child with `ignoreLayout` is placed by its own anchors instead. Its children sit inside its
 * border and padding. With `sizing: 'content'` it fits them (hugs).
 */
export class UIStackNode extends UINode {
    private _direction: 'row' | 'column' = 'column';
    private _gap: number = 4;
    private _justify: StackJustify = 'start';
    private _align: UIAlign = 'stretch';
    private _reverse: boolean = false;
    private _wrap: boolean = false;

    /** Reused across frames, so the layout pass does not reallocate per stack. */
    private readonly _slots: FlexSlot[] = [];
    private readonly _items: FlexItem[] = [];
    private readonly _kids: UINode[] = [];
    private readonly _box: UIRect = { x: 0, y: 0, width: 0, height: 0 };
    private readonly _childRect: UIRect = { x: 0, y: 0, width: 0, height: 0 };

    constructor(name: string = 'stack', direction: 'row' | 'column' = 'column', id?: string) {
        super(name, 'uiStack', id);
        this._direction = direction;
        this._offsetMax = [200, 200];
        // A layout container, not a panel: it starts with no fill of its own.
        this._tint = rgba(0, 0, 0, 0);
    }

    public get direction(): 'row' | 'column' { return this._direction; }
    public set direction(v: 'row' | 'column') { const p = this._direction; this._direction = v === 'row' ? 'row' : 'column'; this._touch(); this._notifyChange('component', 'direction', p, this._direction); }
    public get gap(): number { return this._gap; }
    public set gap(v: number) { const p = this._gap; this._gap = v; this._touch(); this._notifyChange('component', 'gap', p, v); }
    public get justify(): StackJustify { return this._justify; }
    public set justify(v: StackJustify) { const p = this._justify; this._justify = v; this._touch(); this._notifyChange('component', 'justify', p, v); }
    public get align(): UIAlign { return this._align; }
    public set align(v: UIAlign) { const p = this._align; this._align = v; this._touch(); this._notifyChange('component', 'align', p, v); }
    public get reverse(): boolean { return this._reverse; }
    public set reverse(v: boolean) { const p = this._reverse; this._reverse = v; this._touch(); this._notifyChange('component', 'reverse', p, v); }
    /** Children that do not fit start a new line (a row of tags, a wrapping list of icons). */
    public get wrap(): boolean { return this._wrap; }
    public set wrap(v: boolean) { const p = this._wrap; this._wrap = !!v; this._touch(); this._notifyChange('component', 'wrap', p, this._wrap); }

    private _itemsOf(kids: readonly UINode[], horizontal: boolean): FlexItem[] {
        this._items.length = kids.length;
        for (let i = 0; i < kids.length; i++) this._items[i] = kids[i]._flexItem(horizontal);
        return this._items;
    }

    /** With `sizing: 'content'`, the size that fits its children, their gaps, its padding and its border. */
    public get preferredSize(): [number, number] {
        if (this._sizing !== 'content') return super.preferredSize;
        const horizontal = this._direction === 'row';
        const kids = flowChildren(this, this._kids);
        const extent = flexLayout(this._slots, this._itemsOf(kids, horizontal), Infinity, Infinity,
            this._gap, this._justify, this._align, false, this._reverse);
        const [l, t, r, b] = this.effectivePadding;
        const bw = this.effectiveBorderWidth * 2;
        return horizontal
            ? [extent.main + l + r + bw, extent.cross + t + b + bw]
            : [extent.cross + l + r + bw, extent.main + t + b + bw];
    }

    /** @internal Hugging: the size of its children on each pinned axis, never a page measurement. */
    protected _applyContentSize(): void {
        if (this._sizing !== 'content') return;
        const size = this.preferredSize;
        if (this._anchorMin[0] === this._anchorMax[0]) this._rect.width = size[0];
        if (this._anchorMin[1] === this._anchorMax[1]) this._rect.height = size[1];
    }

    /** @internal Lay the children out in flow inside the content box, then solve each in the rect it was given. */
    protected _solveChildren(origin: { x: number, y: number }, scale: number): void {
        const kids = flowChildren(this, this._kids);
        const box = this._contentBox(this._box);
        if (kids.length > 0) {
            const horizontal = this._direction === 'row';
            flexLayout(this._slots, this._itemsOf(kids, horizontal), horizontal ? box.width : box.height,
                horizontal ? box.height : box.width, this._gap, this._justify, this._align, this._wrap, this._reverse);
            for (let i = 0; i < kids.length; i++) {
                const s = this._slots[i];
                if (horizontal) setRect(this._childRect, box.x + s.main, box.y + s.cross, s.mainSize, s.crossSize);
                else setRect(this._childRect, box.x + s.cross, box.y + s.main, s.crossSize, s.mainSize);
                kids[i].solveUIAt(this._childRect, this._rect, this._clipRect, this._resolvedOpacity,
                    this._resolvedVisible, this._onScreen, origin, scale);
            }
        }
        solveOutOfFlow(this, this._rect, this._clipRect, this._resolvedOpacity, this._resolvedVisible, this._onScreen, origin, scale);
    }

    /** @internal */
    protected _serializeUIPayload(): any {
        return {
            direction: this._direction, gap: this._gap, justify: this._justify,
            align: this._align, reverse: this._reverse, ...(this._wrap ? { wrap: true } : {}),
        };
    }

    /** @internal */
    protected _parsePayload(ui: any): void {
        if (ui.direction === 'row' || ui.direction === 'column') this._direction = ui.direction;
        if (typeof ui.gap === 'number') this._gap = ui.gap;
        if (JUSTIFIES.includes(ui.justify)) this._justify = ui.justify;
        if (ALIGNS.includes(ui.align)) this._align = ui.align;
        if (typeof ui.reverse === 'boolean') this._reverse = ui.reverse;
        this._wrap = ui.wrap === true;
    }

    public static parse(parent: Node, json: any): void {
        UINode._parseUI(new UIStackNode(json.name, 'column', json.id), parent, json);
    }
}

/** Flexible empty space inside a {@link UIStackNode}. Draws nothing. */
export class UISpacerNode extends UINode {
    private _flex: number = 1;

    constructor(name: string = 'spacer', id?: string) {
        super(name, 'uiSpacer', id);
        this._tint = rgba(0, 0, 0, 0);
    }

    public get flex(): number { return this._flex; }
    public set flex(v: number) { const p = this._flex; this._flex = Math.max(0, v); this._touch(); this._notifyChange('component', 'flex', p, this._flex); }

    /** @internal Nothing of its own along the stack: its `flex` is its share of the free space. */
    public _flexItem(horizontal: boolean): FlexItem {
        const item = super._flexItem(horizontal);
        item.basis = this._basis >= 0 ? this._basis : 0;
        item.grow = Math.max(this._flex, this._grow);
        item.cross = 0;
        return item;
    }

    /** @internal */
    protected _serializeUIPayload(): any { return { flex: this._flex }; }
    /** @internal */
    protected _parsePayload(ui: any): void { if (typeof ui.flex === 'number') this._flex = Math.max(0, ui.flex); }

    public static parse(parent: Node, json: any): void {
        UINode._parseUI(new UISpacerNode(json.name, json.id), parent, json);
    }
}

/**
 * A uniform grid: its children in cells of one size, row by row, `columns` across (0 fits as many as its width takes).
 * An inventory, a level select, a gallery. A child's own anchors and offsets do not place it; `ignoreLayout` lets one
 * be placed by them instead. With `sizing: 'content'` it fits its rows.
 */
export class UIGridNode extends UINode {
    private _columns: number = 0;
    private _cellSize: [number, number] = [100, 100];
    private _spacing: [number, number] = [8, 8];

    private readonly _cells: { x: number; y: number }[] = [];
    private readonly _kids: UINode[] = [];
    private readonly _box: UIRect = { x: 0, y: 0, width: 0, height: 0 };
    private readonly _childRect: UIRect = { x: 0, y: 0, width: 0, height: 0 };

    constructor(name: string = 'grid', id?: string) {
        super(name, 'uiGrid', id);
        this._offsetMax = [440, 440];
        this._tint = rgba(0, 0, 0, 0);
    }

    /** Cells across; 0: as many as the width takes. */
    public get columns(): number { return this._columns; }
    public set columns(v: number) { const p = this._columns; this._columns = Math.max(0, Math.floor(Number(v) || 0)); this._touch(); this._notifyChange('component', 'columns', p, this._columns); }
    /** Each cell's width and height. */
    public get cellSize(): [number, number] { return this._cellSize; }
    public set cellSize(v: [number, number]) { const p = this._cellSize; this._cellSize = numTuple(v, [100, 100]).map(x => Math.max(1, x)) as [number, number]; this._touch(); this._notifyChange('component', 'cellSize', p, this._cellSize); }
    /** The space between cells, across and down. */
    public get spacing(): [number, number] { return this._spacing; }
    public set spacing(v: [number, number]) { const p = this._spacing; this._spacing = numTuple(v, [8, 8]).map(x => Math.max(0, x)) as [number, number]; this._touch(); this._notifyChange('component', 'spacing', p, this._spacing); }

    public get preferredSize(): [number, number] {
        if (this._sizing !== 'content') return super.preferredSize;
        const kids = flowChildren(this, this._kids);
        const width = super.preferredSize[0];
        const [l, t, r, b] = this.effectivePadding;
        const bw = this.effectiveBorderWidth * 2;
        const g = gridLayout(this._cells, kids.length, this._columns > 0 ? Infinity : width - l - r - bw, this._columns,
            this._cellSize[0], this._cellSize[1], this._spacing[0], this._spacing[1]);
        return [this._columns > 0 ? g.width + l + r + bw : width, g.height + t + b + bw];
    }

    /** @internal */
    protected _applyContentSize(): void {
        if (this._sizing !== 'content') return;
        const size = this.preferredSize;
        if (this._anchorMin[0] === this._anchorMax[0]) this._rect.width = size[0];
        if (this._anchorMin[1] === this._anchorMax[1]) this._rect.height = size[1];
    }

    /** @internal */
    protected _solveChildren(origin: { x: number, y: number }, scale: number): void {
        const kids = flowChildren(this, this._kids);
        const box = this._contentBox(this._box);
        gridLayout(this._cells, kids.length, box.width, this._columns, this._cellSize[0], this._cellSize[1], this._spacing[0], this._spacing[1]);
        for (let i = 0; i < kids.length; i++) {
            setRect(this._childRect, box.x + this._cells[i].x, box.y + this._cells[i].y, this._cellSize[0], this._cellSize[1]);
            kids[i].solveUIAt(this._childRect, this._rect, this._clipRect, this._resolvedOpacity,
                this._resolvedVisible, this._onScreen, origin, scale);
        }
        solveOutOfFlow(this, this._rect, this._clipRect, this._resolvedOpacity, this._resolvedVisible, this._onScreen, origin, scale);
    }

    /** @internal */
    protected _serializeUIPayload(): any {
        return { columns: this._columns, cellSize: [...this._cellSize], spacing: [...this._spacing] };
    }

    /** @internal */
    protected _parsePayload(ui: any): void {
        if (typeof ui.columns === 'number') this._columns = Math.max(0, Math.floor(ui.columns));
        this._cellSize = numTuple(ui.cellSize, [100, 100]);
        this._spacing = numTuple(ui.spacing, [8, 8]);
    }

    public static parse(parent: Node, json: any): void {
        UINode._parseUI(new UIGridNode(json.name, json.id), parent, json);
    }
}

/**
 * A scrolling view: its children are laid out in a content area as tall (or as wide) as they reach, and it shows the
 * part its `scroll` points at, clipping the rest, which takes no clicks either. The mouse wheel scrolls it while the
 * game runs, a script with `scroll`, `scrollBy` and `scrollIntoView`, and the focus moving onto an element out of view
 * brings it in.
 */
export class UIScrollNode extends UINode {
    private _horizontal: boolean = false;
    private _vertical: boolean = true;
    /** Runtime only: where the view is, in reference units from the content's corner. */
    private _scroll: [number, number] = [0, 0];
    private _contentSize: [number, number] = [0, 0];

    private readonly _box: UIRect = { x: 0, y: 0, width: 0, height: 0 };
    private readonly _content: UIRect = { x: 0, y: 0, width: 0, height: 0 };

    constructor(name: string = 'scroll', id?: string) {
        super(name, 'uiScroll', id);
        this._offsetMax = [400, 300];
        this._tint = rgba(0, 0, 0, 0);
        this._clip = true;
        this._interactive = true;
    }

    /** Scrolls across. */
    public get horizontal(): boolean { return this._horizontal; }
    public set horizontal(v: boolean) { const p = this._horizontal; this._horizontal = !!v; this._touch(); this._notifyChange('component', 'horizontal', p, this._horizontal); }
    /** Scrolls down. */
    public get vertical(): boolean { return this._vertical; }
    public set vertical(v: boolean) { const p = this._vertical; this._vertical = !!v; this._touch(); this._notifyChange('component', 'vertical', p, this._vertical); }

    /** Where the view is, across and down, in reference units: 0 shows the start. Kept within the content. */
    public get scroll(): [number, number] { return this._scroll; }
    public set scroll(v: [number, number]) {
        const next = numTuple(v, [0, 0]);
        const max = this.maxScroll;
        this._scroll = [Math.min(max[0], Math.max(0, next[0])), Math.min(max[1], Math.max(0, next[1]))];
        this._touch();
    }

    /** Scroll by an amount, in reference units (a wheel's step, a pad stick's push). */
    public scrollBy(dx: number, dy: number): void {
        this.scroll = [this._scroll[0] + (this._horizontal ? dx : 0), this._scroll[1] + (this._vertical ? dy : 0)];
    }

    /** How far it scrolls on each axis: the content's size beyond the view's. */
    public get maxScroll(): [number, number] {
        const box = this._contentBox(this._box);
        return [
            this._horizontal ? Math.max(0, this._contentSize[0] - box.width) : 0,
            this._vertical ? Math.max(0, this._contentSize[1] - box.height) : 0,
        ];
    }

    /** The content's size as last laid out: how far its children reach. */
    public get contentSize(): readonly [number, number] { return this._contentSize; }

    /** Scroll the least that brings `node` (inside it) wholly into view, as last laid out. */
    public scrollIntoView(node: UINode): void {
        const box = this._contentBox(this._box);
        const r = node.rect;
        let [x, y] = this._scroll;
        if (this._vertical) {
            if (r.y < box.y) y -= box.y - r.y;
            else if (r.y + r.height > box.y + box.height) y += Math.min(r.y - box.y, r.y + r.height - (box.y + box.height));
        }
        if (this._horizontal) {
            if (r.x < box.x) x -= box.x - r.x;
            else if (r.x + r.width > box.x + box.width) x += Math.min(r.x - box.x, r.x + r.width - (box.x + box.width));
        }
        this.scroll = [x, y];
    }

    /**
     * @internal The children against the content area: as wide as the view unless it scrolls across, as tall as they
     * reach when it scrolls down; then shifted by the scroll. Solved twice when the content is larger than the view:
     * once to find how far they reach, once in place.
     */
    protected _solveChildren(origin: { x: number, y: number }, scale: number): void {
        const box = this._contentBox(this._box);
        const solveAt = (w: number, h: number) => {
            setRect(this._content, box.x - this._scroll[0], box.y - this._scroll[1], w, h);
            for (const child of this._children)
                if (child instanceof UINode && child.spawned && !child.isTopLevelRoot)
                    child.solveUI(this._content, this._clipRect, this._resolvedOpacity, this._resolvedVisible, this._onScreen, origin, scale);
        };
        solveAt(box.width, box.height);
        // How far the children reach from the content's corner.
        let reachX = box.width, reachY = box.height;
        for (const child of this._children) {
            if (!(child instanceof UINode) || !child.spawned || child.isTopLevelRoot) continue;
            const r = child.rect;
            reachX = Math.max(reachX, r.x + r.width - this._content.x);
            reachY = Math.max(reachY, r.y + r.height - this._content.y);
        }
        const w = this._horizontal ? reachX : box.width;
        const h = this._vertical ? reachY : box.height;
        this._contentSize = [w, h];
        // A shrunk content takes back a scroll past its end.
        const max = this.maxScroll;
        const clampedX = Math.min(max[0], this._scroll[0]), clampedY = Math.min(max[1], this._scroll[1]);
        const moved = clampedX !== this._scroll[0] || clampedY !== this._scroll[1];
        if (moved) this._scroll = [clampedX, clampedY];
        if (w !== box.width || h !== box.height || moved) solveAt(w, h);
        // The DOM nests the children in this element, so their local rects are measured from its rect, not the content's.
        for (const child of this._children)
            if (child instanceof UINode && child.spawned && !child.isTopLevelRoot) child._localFrom(this._rect);
    }

    /** @internal */
    protected _serializeUIPayload(): any {
        return { horizontal: this._horizontal, vertical: this._vertical };
    }

    /** @internal */
    protected _parsePayload(ui: any): void {
        if (typeof ui.horizontal === 'boolean') this._horizontal = ui.horizontal;
        if (typeof ui.vertical === 'boolean') this._vertical = ui.vertical;
    }

    public static parse(parent: Node, json: any): void {
        UINode._parseUI(new UIScrollNode(json.name, json.id), parent, json);
    }
}
