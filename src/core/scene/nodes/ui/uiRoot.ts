import type { Camera } from "../../../camera";
import { Raycaster } from "../../../raycaster";
import { clamp, quadFromCornersInto, unprojectScreenInto } from "../../../math";
import { UIRect, UIScaleMode, UISpace, copyRect, edgeClamp, projectToScreen, projectWideToScreen, quadHomography, rectOffscreen, rectsEqual, rootScale, setRect, worldUIScale } from "../../../uiLayout";
import { mat4, vec3 } from "gl-matrix";
import { Node } from "../node";
import { UINode, emptyRect, numTuple } from "./uiNode";
import { SCREEN_DEFAULTS, type UIScreenOptions } from "./uiScreens";
import { createComposite, disposeComposite, type UIComposite } from "./uiComposite";

/**
 * What the screen keeps out of an application's way, left, top, right and bottom, in CSS pixels: a phone's notch and
 * home bar, a TV's overscan. The page hosting the application reports it (the published player reads the browser's
 * safe-area insets; Studio's UI mode, its device frame's); a screen Canvas with `respectSafeArea` lays out inside it.
 */
const safeArea: [number, number, number, number] = [0, 0, 0, 0];
export function setUISafeArea(left: number, top: number, right: number, bottom: number): void {
    safeArea[0] = Math.max(0, left || 0); safeArea[1] = Math.max(0, top || 0);
    safeArea[2] = Math.max(0, right || 0); safeArea[3] = Math.max(0, bottom || 0);
}
export function uiSafeArea(): readonly [number, number, number, number] { return safeArea; }

/** The player's UI scale (an accessibility setting, `UI.scale`): every screen Canvas's scale times it. */
let globalScale = 1;
export function setUIScale(scale: number): void { globalScale = Number.isFinite(scale) && scale > 0 ? Math.min(4, Math.max(0.25, scale)) : 1; }
export function uiScaleSetting(): number { return globalScale; }

/**
 * The UI root: the bridge between the scene and a screen (or world) rectangle.
 */

export class UIRootNode extends UINode {
    private _space: UISpace = 'screen';
    private _referenceResolution: [number, number] = [1920, 1080];
    private _scaleMode: UIScaleMode = 'scaleWithScreen';
    private _matchWidthOrHeight: number = 0.5;
    private _referenceDpr: number = 1;

    // --- World-space only ---
    private _uiTargetId: string | null = null;
    private _referenceDistance: number = 10;
    private _minScale: number = 0.1;
    private _maxScale: number = 4;
    private _billboard: boolean = true;
    private _clampToScreen: boolean = false;
    private _hideBehindCamera: boolean = true;
    private _depthComposite: boolean = false;
    /** Its picture in the frame, while the page draws it there (see {@link depthComposite}). Never saved. */
    private _composite: UIComposite | null = null;
    private _focusWrap: boolean = false;
    private _respectSafeArea: boolean = false;
    // How it behaves open as a screen (UI.screens.push): see UIScreenOptions.
    private _pausesApp: boolean = SCREEN_DEFAULTS.pausesApp;
    private _blocksAppInput: boolean = SCREEN_DEFAULTS.blocksAppInput;
    private _freesCursor: boolean = SCREEN_DEFAULTS.freesCursor;
    private _blocksBelow: boolean = SCREEN_DEFAULTS.blocksBelow;
    private _closeOnCancel: boolean = SCREEN_DEFAULTS.closeOnCancel;
    private _initialFocus: string = SCREEN_DEFAULTS.initialFocus;
    // Its place in the screen stack, set by the stack: never saved.
    private _screenOrder: number = 0;
    private _blocksPointer: boolean = false;

    /** Root scale applied by the DOM as a single `transform: scale()`. */
    private _scaleFactor: number = 1;
    private _offscreen: boolean = false;
    private _edgeAngleDeg: number = 0;
    private _planeMatrix: number[] | null = null;
    private readonly _origin: { x: number, y: number } = { x: 0, y: 0 };
    /** Previous resolved geometry, so a root's layoutVersion bumps only on a real change. */
    private readonly _prevRootRect: UIRect = emptyRect();
    private _prevOriginX: number = NaN;
    private _prevOriginY: number = NaN;
    private _prevScaleFactor: number = NaN;
    private _prevPlaneMatrix: number[] | null = null;
    /** Scratch rects for the on-screen test, reused so the solve allocates nothing per frame. */
    private readonly _drawnBounds: UIRect = emptyRect();
    private readonly _viewportBounds: UIRect = emptyRect();

    constructor(name: string = 'UI', space: UISpace = 'screen', id?: string) {
        super(name, 'uiRoot', id);
        this._space = space;
        if (space === 'world') {
            // A world label is anchored at its own point, so it wants a centred pivot and a modest
            // default size rather than the screen root's full-viewport rect.
            this._referenceResolution = [200, 60];
            this._pivot = [0.5, 0.5];
            this._scaleMode = 'constantPixel';
        }
    }

    public get space(): UISpace { return this._space; }
    public set space(v: UISpace) { const p = this._space; this._space = v; this._touch(); this._notifyChange('component', 'space', p, v); }
    public get referenceResolution(): [number, number] { return this._referenceResolution; }
    public set referenceResolution(v: [number, number]) { const p = this._referenceResolution; this._referenceResolution = numTuple(v, [1920, 1080]); this._touch(); this._notifyChange('component', 'referenceResolution', p, this._referenceResolution); }
    public get scaleMode(): UIScaleMode { return this._scaleMode; }
    public set scaleMode(v: UIScaleMode) { const p = this._scaleMode; this._scaleMode = v; this._touch(); this._notifyChange('component', 'scaleMode', p, v); }
    public get matchWidthOrHeight(): number { return this._matchWidthOrHeight; }
    public set matchWidthOrHeight(v: number) { const p = this._matchWidthOrHeight; this._matchWidthOrHeight = clamp(v, 0, 1); this._touch(); this._notifyChange('component', 'matchWidthOrHeight', p, this._matchWidthOrHeight); }
    public get referenceDpr(): number { return this._referenceDpr; }
    public set referenceDpr(v: number) { const p = this._referenceDpr; this._referenceDpr = Math.max(0.01, v); this._touch(); this._notifyChange('component', 'referenceDpr', p, this._referenceDpr); }

    /** Node whose world position this root follows, instead of its own. */
    public get uiTargetId(): string | null { return this._uiTargetId; }
    public set uiTargetId(v: string | null) { const p = this._uiTargetId; this._uiTargetId = v || null; this._touch(); this._notifyChange('component', 'uiTargetId', p, this._uiTargetId); }
    public get referenceDistance(): number { return this._referenceDistance; }
    public set referenceDistance(v: number) { const p = this._referenceDistance; this._referenceDistance = Math.max(0.001, v); this._touch(); this._notifyChange('component', 'referenceDistance', p, this._referenceDistance); }
    public get minScale(): number { return this._minScale; }
    public set minScale(v: number) { const p = this._minScale; this._minScale = Math.max(0, v); this._touch(); this._notifyChange('component', 'minScale', p, this._minScale); }
    public get maxScale(): number { return this._maxScale; }
    public set maxScale(v: number) { const p = this._maxScale; this._maxScale = Math.max(0, v); this._touch(); this._notifyChange('component', 'maxScale', p, this._maxScale); }
    /**
     * Whether the arrow keys and pad wrap round inside this root's menu: Down from the last button comes back to the
     * first. Off, the focus stays at the edge. Tab always wraps.
     */
    public get focusWrap(): boolean { return this._focusWrap; }
    public set focusWrap(v: boolean) { const p = this._focusWrap; this._focusWrap = !!v; this._touch(); this._notifyChange('component', 'focusWrap', p, this._focusWrap); }
    /** A screen Canvas lays out inside the screen's safe area (a phone's notch, a TV's overscan), not under it. */
    public get respectSafeArea(): boolean { return this._respectSafeArea; }
    public set respectSafeArea(v: boolean) { const p = this._respectSafeArea; this._respectSafeArea = !!v; this._touch(); this._notifyChange('component', 'respectSafeArea', p, this._respectSafeArea); }
    /** Opened as a screen, it pauses the application until it closes (UI.screens.push). */
    public get pausesApp(): boolean { return this._pausesApp; }
    public set pausesApp(v: boolean) { const p = this._pausesApp; this._pausesApp = !!v; this._touch(); this._notifyChange('component', 'pausesApp', p, this._pausesApp); }
    /** Opened as a screen, it turns the application's own input maps off (all but `UI`) until it closes. */
    public get blocksAppInput(): boolean { return this._blocksAppInput; }
    public set blocksAppInput(v: boolean) { const p = this._blocksAppInput; this._blocksAppInput = !!v; this._touch(); this._notifyChange('component', 'blocksAppInput', p, this._blocksAppInput); }
    /** Opened as a screen, it frees the mouse until it closes, then captures it again if it was. */
    public get freesCursor(): boolean { return this._freesCursor; }
    public set freesCursor(v: boolean) { const p = this._freesCursor; this._freesCursor = !!v; this._touch(); this._notifyChange('component', 'freesCursor', p, this._freesCursor); }
    /** Opened as a screen, it takes every click over it (nothing below is clicked) and hides the touch controls. */
    public get blocksBelow(): boolean { return this._blocksBelow; }
    public set blocksBelow(v: boolean) { const p = this._blocksBelow; this._blocksBelow = !!v; this._touch(); this._notifyChange('component', 'blocksBelow', p, this._blocksBelow); }
    /** Opened as a screen, the UI map's Cancel closes it, unless a `ui:Cancel` listener cancels the event. */
    public get closeOnCancel(): boolean { return this._closeOnCancel; }
    public set closeOnCancel(v: boolean) { const p = this._closeOnCancel; this._closeOnCancel = !!v; this._touch(); this._notifyChange('component', 'closeOnCancel', p, this._closeOnCancel); }
    /** Opened as a screen, the element (by name) that takes the focus; empty: the first one that can. */
    public get initialFocus(): string { return this._initialFocus; }
    public set initialFocus(v: string) { const p = this._initialFocus; this._initialFocus = String(v ?? '').trim(); this._touch(); this._notifyChange('component', 'initialFocus', p, this._initialFocus); }

    /** Its screen settings, as UI.screens.push reads them. */
    public get screenOptions(): Required<UIScreenOptions> {
        return {
            pausesApp: this._pausesApp, blocksAppInput: this._blocksAppInput, freesCursor: this._freesCursor,
            blocksBelow: this._blocksBelow, closeOnCancel: this._closeOnCancel, initialFocus: this._initialFocus,
        };
    }

    /** Its place in the open screens, 1 at the bottom; 0 while it is not open as a screen. The DOM draws higher on top. */
    public get screenOrder(): number { return this._screenOrder; }
    /** Open as a screen that takes every click over it: its whole rect takes the pointer, so nothing below is clicked. */
    public get blocksPointer(): boolean { return this._blocksPointer; }

    /** @internal Set by the screen stack only (src/modules/ui/screens.ts). */
    public _setScreenState(order: number, blocksPointer: boolean): void {
        if (order === this._screenOrder && blocksPointer === this._blocksPointer) return;
        this._screenOrder = order;
        this._blocksPointer = blocksPointer;
        this._touch();
    }

    public get billboard(): boolean { return this._billboard; }
    public set billboard(v: boolean) { const p = this._billboard; this._billboard = v; this._touch(); this._notifyChange('component', 'billboard', p, v); }
    public get clampToScreen(): boolean { return this._clampToScreen; }
    public set clampToScreen(v: boolean) { const p = this._clampToScreen; this._clampToScreen = v; this._touch(); this._notifyChange('component', 'clampToScreen', p, v); }
    public get hideBehindCamera(): boolean { return this._hideBehindCamera; }
    public set hideBehindCamera(v: boolean) { const p = this._hideBehindCamera; this._hideBehindCamera = v; this._touch(); this._notifyChange('component', 'hideBehindCamera', p, v); }

    /**
     * World UI: drawn INTO the frame while the application runs, so what stands in front of it hides it (a nameplate
     * behind a wall), rather than over everything. Needs a page that can draw its own elements (Chromium's
     * HTML-in-Canvas: the desktop app turns it on); elsewhere, and with Clamp to screen, it draws over the frame as
     * before. In Studio's editor it is drawn over the view, to select and edit.
     */
    public get depthComposite(): boolean { return this._depthComposite; }
    public set depthComposite(v: boolean) {
        const p = this._depthComposite;
        this._depthComposite = !!v;
        if (!this.wantsComposite) this._endComposite();
        this._touch();
        this._notifyChange('component', 'depthComposite', p, this._depthComposite);
    }
    /** It asks to be drawn into the frame: world space, {@link depthComposite} on, not clamped to the screen. */
    public get wantsComposite(): boolean { return this._space === 'world' && this._depthComposite && !this._clampToScreen; }
    /** It is drawn into the frame now: the page drew its picture, which the frame shows in its place. */
    public get composited(): boolean { return this._composite !== null; }

    /**
     * @internal The UI layer's picture of this panel (its elements drawn into a canvas): shown in the frame from now on,
     * in place of the elements, which the layer keeps on the page unseen for the pointer and the focus.
     */
    public _uploadComposite(source: TexImageSource, width: number, height: number): void {
        if (!this.wantsComposite || !this._scene || width <= 0 || height <= 0) return;
        this._composite ??= createComposite(this);
        this._composite.texture.uploadSource(source, width, height);
    }

    /** @internal Draw over the frame again: the page stopped drawing it, or the panel no longer asks to be drawn in. */
    public _endComposite(): void {
        if (!this._composite) return;
        disposeComposite(this._composite);
        this._composite = null;
    }

    /** The scale the DOM layer applies to this root's element. */
    public get scaleFactor(): number { return this._scaleFactor; }
    /** Where this root's rect starts in viewport CSS pixels. */
    public get origin(): { x: number, y: number } { return this._origin; }

    /**
     * True when a world-space anchor is outside the viewport (or behind the camera) and `clampToScreen`
     * pinned it to an edge. Meaningless for a screen-space root, which is always on screen.
     */
    public get offscreen(): boolean { return this._offscreen; }

    /**
     * Direction from the viewport centre toward a clamped world anchor: degrees, 0 = right, growing
     * CLOCKWISE, so it can be fed straight to a CSS `rotate()` on a marker glyph.
     */
    public get edgeAngleDeg(): number { return this._edgeAngleDeg; }

    /**
     * The `matrix3d` that lays this root flat in the world, or null when it is billboarded (the usual
     * case) or cannot be projected. Set only when `billboard` is false — see {@link quadHomography}.
     */
    public get planeMatrix(): number[] | null { return this._planeMatrix; }

    /**
     * World roots, and screen roots with no root above them, are solved by the scene's pass through
     * {@link solveRoot}. A screen root nested in other UI is solved by its parent's walk instead: it fills
     * the parent's rect and inherits the parent's scale, so its own scale mode does not apply.
     */
    public get isTopLevelRoot(): boolean {
        if (this._space === 'world') return true;
        for (let n = this.parent; n; n = n.parent) if (n instanceof UIRootNode) return false;
        return true;
    }

    /** @internal A nested screen root fills its parent; it has no anchors of its own to solve. */
    protected _solveOwnRect(parentRect: UIRect): void {
        copyRect(this._rect, parentRect);
    }

    public solveUI(
        parentRect: UIRect,
        parentClip: UIRect,
        parentOpacity: number,
        parentVisible: boolean,
        parentOnScreen: boolean,
        origin: { x: number, y: number },
        scale: number,
    ): void {
        super.solveUI(parentRect, parentClip, parentOpacity, parentVisible, parentOnScreen, origin, scale);
        this._adoptParentSpace(scale);
    }

    public solveUIAt(
        rect: UIRect,
        containerRect: UIRect,
        parentClip: UIRect,
        parentOpacity: number,
        parentVisible: boolean,
        parentOnScreen: boolean,
        origin: { x: number, y: number },
        scale: number,
    ): void {
        super.solveUIAt(rect, containerRect, parentClip, parentOpacity, parentVisible, parentOnScreen, origin, scale);
        this._adoptParentSpace(scale);
    }

    public solveUIInSlot(
        slot: UIRect,
        stackRect: UIRect,
        parentClip: UIRect,
        parentOpacity: number,
        parentVisible: boolean,
        parentOnScreen: boolean,
        origin: { x: number, y: number },
        scale: number,
        horizontal: boolean,
        align: 'start' | 'center' | 'end' | 'stretch',
    ): void {
        super.solveUIInSlot(slot, stackRect, parentClip, parentOpacity, parentVisible, parentOnScreen,
            origin, scale, horizontal, align);
        this._adoptParentSpace(scale);
    }

    /** A nested root's readouts describe where its parent's walk put it. */
    private _adoptParentSpace(scale: number): void {
        this._scaleFactor = scale;
        this._origin.x = this._screenRect.x;
        this._origin.y = this._screenRect.y;
        this._planeMatrix = null;
        this._offscreen = false;
    }

    /**
     * Resolve this root and its whole subtree. Called by the scene's UI pass for a top-level root (see
     * {@link isTopLevelRoot}): its rect comes from the viewport or a projection, never from a parent rect.
     *
     * @param viewProj `projection * view` for the active camera, or null when there is no camera — world
     *                 roots then do not resolve.
     * @param wide     The active camera when it is a Wide Camera, whose picture `viewProj` does not describe.
     */
    public solveRoot(
        viewportWidth: number,
        viewportHeight: number,
        dpr: number,
        viewProj: mat4 | null,
        cameraOrthographic: boolean,
        orthoVerticalExtent: number,
        wide: Camera | null = null,
    ): void {
        this._wide = wide;
        copyRect(this._prevRootRect, this._rect);

        if (this._space === 'world')
            this._solveWorldRoot(viewportWidth, viewportHeight, viewProj, cameraOrthographic, orthoVerticalExtent);
        else
            this._solveScreenRoot(viewportWidth, viewportHeight, dpr);

        copyRect(this._localRect, this._rect);
        setRect(this._screenRect,
            this._origin.x, this._origin.y,
            this._rect.width * this._scaleFactor, this._rect.height * this._scaleFactor);
        copyRect(this._clipRect, this._rect);

        this._resolvedOpacity = this._opacity;
        this._resolvedVisible = this._visible;

        // Origin and scale, not just the rect: a WORLD-space root's rect is constant (it is always its
        // reference resolution) and only the origin and scale move as the camera does.
        if (!rectsEqual(this._prevRootRect, this._rect)
            || this._origin.x !== this._prevOriginX
            || this._origin.y !== this._prevOriginY
            || this._scaleFactor !== this._prevScaleFactor
            || !samePlane(this._planeMatrix, this._prevPlaneMatrix)) {
            this._layoutVersion++;
        }
        this._prevOriginX = this._origin.x;
        this._prevOriginY = this._origin.y;
        this._prevScaleFactor = this._scaleFactor;
        // quadHomography returns a fresh array each frame, so the comparison above is by value.
        this._prevPlaneMatrix = this._planeMatrix;

        if (this._composite) this._placeComposite(viewProj, viewportWidth, viewportHeight);
        this._solveChildren(this._origin, this._scaleFactor);
    }

    private _solveScreenRoot(viewportWidth: number, viewportHeight: number, dpr: number): void {
        // Inside the safe area when asked: the rect is what is left of the viewport, its origin the area's corner.
        const [l, t, r, b] = this._respectSafeArea ? safeArea : NO_INSETS;
        const width = Math.max(0, viewportWidth - l - r), height = Math.max(0, viewportHeight - t - b);
        this._scaleFactor = rootScale(
            this._scaleMode, width, height,
            this._referenceResolution[0], this._referenceResolution[1],
            this._matchWidthOrHeight, dpr, this._referenceDpr) * globalScale;

        // The root's rect is the viewport expressed in reference units, so every descendant lays out in
        // those units and the DOM applies one scale at the top.
        const s = this._scaleFactor > 0 ? this._scaleFactor : 1;
        setRect(this._rect, 0, 0, width / s, height / s);
        this._origin.x = l;
        this._origin.y = t;
        // A collapsed host (a hidden panel, a minimised window) shows nothing.
        this._onScreen = viewportWidth > 0 && viewportHeight > 0;
    }

    /** The Wide Camera the last solve was seen through, or null. */
    private _wide: Camera | null = null;
    private _project(viewProj: mat4, world: vec3, width: number, height: number) {
        return this._wide?.wide ? projectWideToScreen(this._wide, world, width, height) : projectToScreen(viewProj, world, width, height);
    }

    /** The point `distance` away in the direction a Wide Camera shows at a screen position. */
    private _wideAt(camera: Camera, x: number, y: number, width: number, height: number, distance: number, out: vec3): vec3 {
        const ray = Raycaster.screenToRay(x, y, width, height, camera);
        return vec3.scaleAndAdd(out, ray.origin, ray.direction, distance);
    }

    private _solveWorldRoot(
        viewportWidth: number,
        viewportHeight: number,
        viewProj: mat4 | null,
        orthographic: boolean,
        orthoVerticalExtent: number,
    ): void {
        setRect(this._rect, 0, 0, this._referenceResolution[0], this._referenceResolution[1]);

        this._planeMatrix = null;
        this._offscreen = false;

        if (!viewProj) {
            // No active camera: resolve to a hidden zero-scale rect rather than leaving last frame's
            // values, which would freeze the label mid-air.
            this._scaleFactor = 0;
            this._origin.x = this._origin.y = 0;
            this._onScreen = false;
            return;
        }

        const anchorNode = this._uiTargetId ? this._scene?.getNodeById(this._uiTargetId) ?? null : null;
        const world = anchorNode ? anchorNode.worldPosition : this.worldPosition;
        const p = this._project(viewProj, world, viewportWidth, viewportHeight);

        this._scaleFactor = worldUIScale(orthographic, p.distance, this._referenceDistance,
            this._minScale, this._maxScale, viewportHeight, orthoVerticalExtent);

        // The pivot is what actually anchors the element to the projected point: a (0.5, 1) pivot hangs
        // the rect ABOVE the point, which is what a nameplate wants.
        const w = this._rect.width * this._scaleFactor;
        const h = this._rect.height * this._scaleFactor;
        let ox = p.x - this._pivot[0] * w;
        let oy = p.y - this._pivot[1] * h;

        if (this._clampToScreen) {
            // edgeClamp mirrors a behind-camera projection through the centre: such a projection lands on
            // the opposite side of the screen from the object.
            const pinned = edgeClamp(ox, oy, w, h, viewportWidth, viewportHeight, 0, !p.inFront);
            ox = pinned.x;
            oy = pinned.y;
            this._offscreen = pinned.offscreen;
            this._edgeAngleDeg = pinned.angleDeg;
        }

        this._origin.x = ox;
        this._origin.y = oy;
        // A clamped label stays ON screen even when the anchor is behind the camera, so hideBehindCamera
        // does not apply to one.
        this._onScreen = p.inFront || this._clampToScreen || !this._hideBehindCamera;
        setRect(this._viewportBounds, 0, 0, viewportWidth, viewportHeight);

        if (!this._billboard) { this._solvePlaneMatrix(viewProj, viewportWidth, viewportHeight); return; }

        // Off the edge of the viewport: nothing of it is drawn. A clamped label is pinned inside, so it
        // never is.
        if (this._onScreen && !this._clampToScreen) {
            setRect(this._drawnBounds, ox, oy, w, h);
            if (rectOffscreen(this._drawnBounds, this._viewportBounds)) this._onScreen = false;
        }
    }

    /**
     * Project the reference rect's four world corners and solve the transform that lays this root flat in
     * the world — a poster on a wall rather than a label facing the camera.
     *
     * The rect is planar, so its image under a perspective camera is exactly a homography. The corners sit
     * on the node's own XY plane, scaled so the reference resolution spans one world unit per
     * {@link referenceDistance}, with the pivot deciding where the node's origin sits in the quad.
     */
    private _solvePlaneMatrix(viewProj: mat4, viewportWidth: number, viewportHeight: number): void {
        const world = this.worldTransform;
        const w = this._rect.width;
        const h = this._rect.height;
        // One reference unit maps to 1/referenceDistance world units, so referenceDistance reads as
        // "reference pixels per world unit" here — the same knob that scales a billboarded root.
        const s = this._referenceDistance > 0 ? 1 / this._referenceDistance : 1;

        const corners: ([number, number] | null)[] = [];
        for (const [cx, cy] of [[0, 0], [w, 0], [w, h], [0, h]]) {
            // UI space is Y-down; the world plane is Y-up, hence the negated Y.
            const lx = (cx - this._pivot[0] * w) * s;
            const ly = -(cy - this._pivot[1] * h) * s;
            const wp = vec3.transformMat4(vec3.create(), vec3.fromValues(lx, ly, 0), world);
            const p = this._project(viewProj, wp, viewportWidth, viewportHeight);
            corners.push(p.inFront ? [p.x, p.y] : null);
        }

        this._planeMatrix = quadHomography(corners, w, h);
        // A quad with a corner behind the camera has no valid 2D image; treat it as offscreen.
        if (!this._planeMatrix) { this._onScreen = false; return; }

        // The drawn quad is the projected corners' bounds; all of it past an edge shows nothing.
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const c of corners) {
            if (!c) continue;
            if (c[0] < minX) minX = c[0];
            if (c[0] > maxX) maxX = c[0];
            if (c[1] < minY) minY = c[1];
            if (c[1] > maxY) maxY = c[1];
        }
        setRect(this._drawnBounds, minX, minY, maxX - minX, maxY - minY);
        if (rectOffscreen(this._drawnBounds, this._viewportBounds)) this._onScreen = false;
    }

    /**
     * Lay the composite's quad over exactly what the panel shows: a flat panel on its own plane in the world; a
     * billboard over its rectangle on the screen, at the depth of the point it labels, so the world in front of that
     * point hides it.
     */
    private _placeComposite(viewProj: mat4 | null, viewportWidth: number, viewportHeight: number): void {
        const composite = this._composite!;
        const sprite = composite.sprite;
        const show = !!viewProj && this._visible && this._onScreen && this._scaleFactor > 0 && this.wantsComposite;
        if (show) {
            const w = this._rect.width, h = this._rect.height;
            if (!this._billboard) {
                const world = this.worldTransform;
                const s = this._referenceDistance > 0 ? 1 / this._referenceDistance : 1;
                const corner = (cx: number, cy: number, out: vec3) =>
                    vec3.transformMat4(out, vec3.set(out, (cx - this._pivot[0] * w) * s, -(cy - this._pivot[1] * h) * s, 0), world);
                quadFromCornersInto(sprite.quad, corner(0, 0, _tl), corner(w, 0, _tr), corner(0, h, _bl));
            } else {
                const anchorNode = this._uiTargetId ? this._scene?.getNodeById(this._uiTargetId) ?? null : null;
                const p = anchorNode ? anchorNode.worldPosition : this.worldPosition;
                const wide = this._wide?.wide ? this._wide : null;
                const away = wide ? vec3.distance(wide.position, p) : 0;
                const cz = viewProj![2] * p[0] + viewProj![6] * p[1] + viewProj![10] * p[2] + viewProj![14];
                const cw = viewProj![3] * p[0] + viewProj![7] * p[1] + viewProj![11] * p[2] + viewProj![15];
                const ndcZ = cz / cw;
                const sw = w * this._scaleFactor, sh = h * this._scaleFactor;
                const ox = this._origin.x, oy = this._origin.y;
                mat4.invert(_invViewProj, viewProj!);
                if (wide) {
                    this._wideAt(wide, ox, oy, viewportWidth, viewportHeight, away, _tl);
                    this._wideAt(wide, ox + sw, oy, viewportWidth, viewportHeight, away, _tr);
                    this._wideAt(wide, ox, oy + sh, viewportWidth, viewportHeight, away, _bl);
                }
                const ok = !!wide || unprojectScreenInto(_tl, _invViewProj, ox, oy, ndcZ, viewportWidth, viewportHeight)
                    && unprojectScreenInto(_tr, _invViewProj, ox + sw, oy, ndcZ, viewportWidth, viewportHeight)
                    && unprojectScreenInto(_bl, _invViewProj, ox, oy + sh, ndcZ, viewportWidth, viewportHeight);
                if (ok) quadFromCornersInto(sprite.quad, _tl, _tr, _bl);
            }
            sprite.opacity = clamp(this._opacity, 0, 1);
        }
        if (sprite.visible !== show) sprite.visible = show;
    }

    /** @internal */
    protected _serializeUIPayload(): any {
        return {
            space: this._space,
            referenceResolution: [...this._referenceResolution],
            scaleMode: this._scaleMode,
            matchWidthOrHeight: this._matchWidthOrHeight,
            referenceDpr: this._referenceDpr,
            uiTargetId: this._uiTargetId,
            referenceDistance: this._referenceDistance,
            minScale: this._minScale,
            maxScale: this._maxScale,
            billboard: this._billboard,
            clampToScreen: this._clampToScreen,
            hideBehindCamera: this._hideBehindCamera,
            ...(this._depthComposite ? { depthComposite: true } : {}),
            ...(this._focusWrap ? { focusWrap: true } : {}),
            ...(this._respectSafeArea ? { respectSafeArea: true } : {}),
            ...this._serializeScreen(),
        };
    }

    /** The `screen` block: only what differs from the defaults, so a HUD carries nothing. */
    private _serializeScreen(): { screen?: UIScreenOptions } {
        const screen: Record<string, unknown> = {};
        const own = this.screenOptions;
        for (const key of Object.keys(SCREEN_DEFAULTS) as (keyof UIScreenOptions)[])
            if (own[key] !== SCREEN_DEFAULTS[key]) screen[key] = own[key];
        return Object.keys(screen).length > 0 ? { screen: screen as UIScreenOptions } : {};
    }

    /** @internal */
    protected _parsePayload(ui: any): void {
        if (ui.space === 'world' || ui.space === 'screen') this._space = ui.space;
        this._referenceResolution = numTuple(ui.referenceResolution, this._referenceResolution);
        if (ui.scaleMode === 'constantPixel' || ui.scaleMode === 'scaleWithScreen' || ui.scaleMode === 'constantPhysical')
            this._scaleMode = ui.scaleMode;
        if (typeof ui.matchWidthOrHeight === 'number') this._matchWidthOrHeight = clamp(ui.matchWidthOrHeight, 0, 1);
        if (typeof ui.referenceDpr === 'number') this._referenceDpr = Math.max(0.01, ui.referenceDpr);
        this._uiTargetId = typeof ui.uiTargetId === 'string' ? ui.uiTargetId : null;
        if (typeof ui.referenceDistance === 'number') this._referenceDistance = Math.max(0.001, ui.referenceDistance);
        if (typeof ui.minScale === 'number') this._minScale = Math.max(0, ui.minScale);
        if (typeof ui.maxScale === 'number') this._maxScale = Math.max(0, ui.maxScale);
        if (typeof ui.billboard === 'boolean') this._billboard = ui.billboard;
        if (typeof ui.clampToScreen === 'boolean') this._clampToScreen = ui.clampToScreen;
        if (typeof ui.hideBehindCamera === 'boolean') this._hideBehindCamera = ui.hideBehindCamera;
        this._depthComposite = ui.depthComposite === true;
        this._focusWrap = ui.focusWrap === true;
        this._respectSafeArea = ui.respectSafeArea === true;
        const screen = ui.screen && typeof ui.screen === 'object' ? ui.screen : {};
        const flag = (v: unknown, fallback: boolean) => typeof v === 'boolean' ? v : fallback;
        this._pausesApp = flag(screen.pausesApp, SCREEN_DEFAULTS.pausesApp);
        this._blocksAppInput = flag(screen.blocksAppInput, SCREEN_DEFAULTS.blocksAppInput);
        this._freesCursor = flag(screen.freesCursor, SCREEN_DEFAULTS.freesCursor);
        this._blocksBelow = flag(screen.blocksBelow, SCREEN_DEFAULTS.blocksBelow);
        this._closeOnCancel = flag(screen.closeOnCancel, SCREEN_DEFAULTS.closeOnCancel);
        this._initialFocus = typeof screen.initialFocus === 'string' ? screen.initialFocus.trim() : SCREEN_DEFAULTS.initialFocus;
    }

    public static parse(parent: Node, json: any): void {
        UINode._parseUI(new UIRootNode(json.name, 'screen', json.id), parent, json);
    }
}

const NO_INSETS: readonly [number, number, number, number] = [0, 0, 0, 0];
/** Scratch for placing a composite: reused, so the solve allocates nothing per frame. */
const _tl = vec3.create(), _tr = vec3.create(), _bl = vec3.create();
const _invViewProj = mat4.create();

/** Whether two plane matrices place the quad identically (both absent counts as the same). */
function samePlane(a: number[] | null, b: number[] | null): boolean {
    if (a === b) return true;
    if (!a || !b || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
}
