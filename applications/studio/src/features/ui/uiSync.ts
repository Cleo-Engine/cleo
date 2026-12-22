import { Input, InputSystem, TextureManager } from 'cleo';
import type { UINode, UIColor, RichRun } from 'cleo';
import { UI_FONT, buttonOverlay, isUI, measuredByPage, uiStackIndex } from './uiTypes';
import { uiRuntime } from './uiRuntime';
import { isLiveTexture, renderTexturePicture } from '../../utils/renderTexturePictures';
import { compositeCaptureCount, compositeRootOf, stepComposites } from './uiComposite';
import { clamp } from '@cleo/app-kit/utils/math';

/**
 * The imperative half of the application-UI renderer.
 *
 * React owns structure and re-renders only when the scene tree changes. Everything that moves — rects,
 * opacity, text, fill fractions — is written straight to the DOM from here, once per frame, skipping any
 * node whose `layoutVersion` / `revision` has not moved.
 */

/** The DOM handles for one UI node. Sub-element refs are null for types that do not use them. */
export interface UIBinding {
    node: UINode;
    box: HTMLElement;
    /** Text span for a text/button/toggle label, kept separate so children are not clobbered. */
    label?: HTMLElement | null;
    image?: HTMLImageElement | null;
    /** Filled portion of a progress bar or slider. */
    fill?: HTMLElement | null;
    /** Slider knob. */
    knob?: HTMLElement | null;
    input?: HTMLInputElement | null;
    /** Where a UI Video's own <video> goes: a layer filling its box, under its children. */
    media?: HTMLElement | null;
    lastLayout: number;
    lastRevision: number;
    /** An image node whose texture had no image to show at its last sync (loading, or released after upload). */
    waitingImage?: boolean;
    /** An image node showing a Render Texture: the canvas its picture is drawn in, and the picture it holds. */
    live?: { id: string; canvas: HTMLCanvasElement; version: number } | null;
    /** The node held the focus (or a text field the keyboard) at the last sync: the page's focus moves on a change only. */
    hadFocus?: boolean;
    hadEditing?: boolean;
    /** The drop shadow its look asks for, which the focus ring's halo joins while it holds the focus. */
    shadow?: string;
    /** What its label was last written from: rebuilt only when this moves. */
    textKey?: string;
    /** The actions its rich text shows as key caps, whose device is checked every frame (null: none). */
    glyphActions?: string[] | null;
    /** The device family each key cap was drawn for, joined. */
    glyphDevices?: string;
    /** A world root drawn into the frame at its last layout write: its own elements are kept unseen. */
    composited?: boolean;
}

type Look = Record<string, unknown>;

/** Its look now: in the state Studio forces on it while authoring, else the state the pointer and the focus put it in. */
function lookOf(node: UINode, view: UIEditorView | null): Look {
    const forced = view?.forced.get(node.id);
    const state = forced ? (forced === 'normal' ? null : forced) : node.lookState;
    return node.look(state) as Look;
}

const colorOf = (v: unknown): UIColor | undefined => Array.isArray(v) && v.length === 4 ? v as UIColor : undefined;
const numberOf = (v: unknown, d: number): number => typeof v === 'number' && Number.isFinite(v) ? v : d;

/** The CSS background for a fill colour and, when it has one, the gradient it fades into. */
export function fillCss(look: Look): string {
    const tint = colorOf(look.tint) ?? colorOf(look.textColor);
    const to = colorOf(look.gradientColor);
    if (to && to[3] > 0)
        return `linear-gradient(${numberOf(look.gradientAngle, 180)}deg, ${cssColor(tint ?? [0, 0, 0, 0])}, ${cssColor(to)})`;
    return cssColor(tint);
}

/** The CSS shadow its look asks for (`text` for a text's own shadow, which has no spread), or ''. */
export function shadowCss(look: Look, text = false): string {
    const color = colorOf(look.shadowColor);
    if (!color || color[3] <= 0) return '';
    const [x, y] = Array.isArray(look.shadowOffset) ? look.shadowOffset as number[] : [0, 4];
    const blur = numberOf(look.shadowBlur, 8);
    return text ? `${x}px ${y}px ${blur}px ${cssColor(color)}` : `${x}px ${y}px ${blur}px ${numberOf(look.shadowSpread, 0)}px ${cssColor(color)}`;
}

/** The CSS border radius: per corner when any is set, else the one radius. */
export function radiusCss(look: Look): string {
    const corners = Array.isArray(look.cornerRadii) ? look.cornerRadii as number[] : null;
    if (corners && corners.some(v => v > 0)) return corners.map(v => `${v}px`).join(' ');
    const r = numberOf(look.borderRadius, 0);
    return r ? `${r}px` : '';
}

/** A style's transition between looks, as CSS. */
function transitionCss(node: UINode): string {
    const s = node.styleBehaviour.transition;
    return s > 0 ? ['background', 'color', 'box-shadow', 'border-color', 'opacity'].map(p => `${p} ${s}s ease`).join(', ') : '';
}

/** Fonts the theme names, each loaded into the page once (a `data:` file imported into the project, or a URL). */
const loadedFonts = new Set<string>();
export function loadThemeFonts(): void {
    if (typeof document === 'undefined' || typeof FontFace === 'undefined') return;
    for (const f of uiRuntime().theme().fonts ?? []) {
        const key = `${f.family}|${f.weight ?? ''}|${f.style ?? ''}|${f.src.length}|${f.src.slice(0, 64)}`;
        if (loadedFonts.has(key)) continue;
        loadedFonts.add(key);
        try {
            const face = new FontFace(f.family, `url(${JSON.stringify(f.src)})`, { weight: f.weight ?? 'normal', style: f.style ?? 'normal' });
            (document.fonts as unknown as { add(face: FontFace): void }).add(face);
            void face.load().catch(() => loadedFonts.delete(key));
        } catch { loadedFonts.delete(key); }
    }
}

export type UIRegistry = Map<string, UIBinding>;

/** A look a button is shown in while authoring, whatever the pointer is doing (the inspector's Preview state). */
export type UIForcedState = 'normal' | 'hover' | 'pressed' | 'focused' | 'disabled';

/**
 * Studio's authoring view of the UI, never the application's: elements hidden in the editor only (not their saved
 * visibility), elements locked against picking (clicks go through them), and looks forced for a preview. Absent in
 * Play and in the published player. `version` moves on every change, so the layer re-writes what it shows.
 */
export interface UIEditorView {
    hidden: ReadonlySet<string>;
    locked: ReadonlySet<string>;
    forced: ReadonlyMap<string, UIForcedState>;
    /** The pointer is previewed: interactive elements hear it as in the application (UILayer's `preview`). */
    preview?: boolean;
    version: number;
}

/** `[r,g,b,a]` in 0..1 sRGB to a CSS colour. */
export function cssColor(c: UIColor | undefined): string {
    if (!c) return 'transparent';
    const to255 = (v: number) => Math.round(clamp(v, 0, 1) * 255);
    return `rgba(${to255(c[0])}, ${to255(c[1])}, ${to255(c[2])}, ${clamp(c[3], 0, 1)})`;
}

/**
 * Resolve a texture id to a URL an `<img>` can load. Returns '' for an unknown id rather than throwing,
 * so a texture that has not finished loading renders empty.
 */
export function textureSrc(id: string | null): string {
    if (!id) return '';
    const texture = TextureManager.Instance.getTexture(id);
    // A published application lets go of images nothing showed (TextureManager.setRetention): decode it again. The
    // binding re-syncs when it arrives (syncUI, imageRevision).
    if (texture?.released) { void TextureManager.Instance.ensureImage(id); return ''; }
    const data = texture?.data as HTMLImageElement | undefined;
    return data && typeof data.src === 'string' ? data.src : '';
}

/**
 * How the page scales an image: crisp, pixel for pixel, when its texture is sampled `nearest` (pixel art, as the
 * application's own sprites show it); smoothed otherwise.
 */
export function imageRendering(id: string | null): string {
    const texture = id ? TextureManager.Instance.getTexture(id) : null;
    return texture?.config.magFilter === 'nearest' ? 'pixelated' : '';
}

/**
 * The CSS `display` a visible node should use. Only one sync path may write `display`: layout and content
 * run on independent version counters, so a second writer would reset a flex box on a layout-only frame.
 */
function displayFor(node: UINode): string {
    return (isUI(node, 'uiText') || isUI(node, 'uiButton') || isUI(node, 'uiToggle') || isUI(node, 'uiKeyCapture'))
        ? 'flex' : 'block';
}

/**
 * How a Text's white space reads. A new line in it (Enter, in its Text box) is always a line break: with Wrap on, long lines
 * also wrap at the width and runs of spaces collapse (`pre-line`); with Wrap off, it stays on its lines and its spaces
 * stay as typed (`pre`), never `nowrap`, which runs every line into one.
 */
export function textWhiteSpace(wrap: boolean): string {
    return wrap ? 'pre-line' : 'pre';
}

/** A font size in pixels at the player's text size (UI.textScale). */
function textPx(px: number): string {
    return `${px * uiRuntime().textScale()}px`;
}

/** What a key cap can show: a key (or mouse button), a pad's button, an on-screen control. */
export type GlyphFamily = 'keyboard' | 'gamepad' | 'touch';

/**
 * The device an action's key cap shows: the one the player last used it with; before that, the on-screen controls on a
 * touch screen that has them for it, else the keyboard.
 */
export function glyphFamily(action: string): GlyphFamily {
    const device = InputSystem.instance.device(action);
    if (device === 'gamepad' || device === 'gamepadAxis') return 'gamepad';
    if (device === 'virtual' || device === 'touch') return 'touch';
    if (!device && touchScreen() && onScreenControl(action)) return 'touch';
    return 'keyboard';
}

/** `Input.hasTouchScreen`, asked at most once a second: key caps ask it for every label, every frame. */
let touchScreenAt = -Infinity;
let touchScreenWas = false;
function touchScreen(): boolean {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (now - touchScreenAt > 1000) { touchScreenAt = now; touchScreenWas = Input.hasTouchScreen; }
    return touchScreenWas;
}

/** For tests: ask the device again on the next key cap. */
export function forgetTouchScreen(): void { touchScreenAt = -Infinity; }

/** The on-screen control (a stick or button of Options > Project > Input) bound to an action, or null. */
function onScreenControl(action: string): { id: string; label?: string } | null {
    const input = InputSystem.instance;
    const found = input.findAction(action);
    if (!found) return null;
    for (const binding of found.action.bindings) {
        const source = binding.source;
        if (source.device !== 'virtual') continue;
        return input.map.virtualControls.find(c => c.id === source.control) ?? { id: source.control };
    }
    return null;
}

/**
 * What an action's key cap reads: its binding for that device (else any), or the action's name when unbound. On a
 * touch screen, the on-screen button's label, as the player sees it on the button.
 */
export function glyphLabel(action: string, family: GlyphFamily = glyphFamily(action)): string {
    const input = InputSystem.instance;
    if (family === 'touch') {
        const control = onScreenControl(action);
        if (control) return control.label?.trim() || action;
    }
    const source = input.bindingFor(action, { device: family === 'gamepad' ? 'gamepad' : 'keyboard' }) ?? input.bindingFor(action);
    return source ? uiRuntime().inputLabel(source) : action;
}

/** A key cap: the binding's name in a rounded frame, in the text's own colour and font (not a <kbd>'s monospace). */
const KEYCAP_CSS = 'display:inline-block;padding:0 0.35em;margin:0 0.1em;border:1px solid currentColor;font-family:inherit;'
    + 'border-radius:0.3em;font-size:0.85em;line-height:1.35;vertical-align:baseline;white-space:nowrap';

/** One run of rich text as an element: a span with its style, a key cap for an action, a break. */
function runElement(run: RichRun): HTMLElement {
    if (run.br) return document.createElement('br');
    const el = document.createElement(run.action ? 'kbd' : 'span');
    if (run.action) {
        el.style.cssText = KEYCAP_CSS;
        el.textContent = glyphLabel(run.action);
        el.dataset.action = run.action;
    } else el.textContent = run.text;
    const s = el.style;
    if (run.bold) s.fontWeight = '700';
    if (run.italic) s.fontStyle = 'italic';
    const lines = [run.underline ? 'underline' : '', run.strike ? 'line-through' : ''].filter(Boolean).join(' ');
    if (lines) s.textDecoration = lines;
    if (run.color) {
        const c = run.color.startsWith('$') ? uiRuntime().themeToken(run.color.slice(1)) : run.color;
        if (Array.isArray(c)) s.color = cssColor(c as UIColor);
        else if (typeof c === 'string') s.color = c;
    }
    if (run.size) s.fontSize = run.size.endsWith('%') ? `${parseFloat(run.size) / 100}em` : textPx(parseFloat(run.size));
    return el;
}

/**
 * Write a label's text: plain, or (rich) as styled runs and key caps. Rebuilt only when what it is drawn from moved: the
 * text, the bindings (a rebind), the device a key cap shows, the theme (a colour token).
 */
export function writeLabel(binding: UIBinding, text: string, rich: boolean): void {
    const label = binding.label;
    if (!label) return;
    if (!rich || typeof document === 'undefined') {
        binding.glyphActions = null;
        const key = `p|${text}`;
        if (binding.textKey !== key) { binding.textKey = key; label.textContent = text; }
        return;
    }
    const runtime = uiRuntime();
    const runs = runtime.parseRichText(text);
    const actions = runs.filter(r => r.action).map(r => r.action as string);
    binding.glyphActions = actions.length ? actions : null;
    binding.glyphDevices = actions.map(glyphFamily).join(',');
    const key = `r|${text}|${InputSystem.instance.bindingsVersion}|${binding.glyphDevices}|${runtime.themeVersion()}|${runtime.stringsVersion()}`;
    if (binding.textKey === key) return;
    binding.textKey = key;
    label.replaceChildren(...runs.map(runElement));
}

/**
 * How a Text's label meets its rect: cut or ending in an ellipsis past its edge or past its line limit. The line limit
 * of an ellipsis with no `maxLines` is as many lines as its rect holds, so it is written again when the rect moves.
 */
function applyTextOverflow(binding: UIBinding, look: Look): void {
    const { node, label } = binding;
    if (!label || !isUI(node, 'uiText')) return;
    const ls = label.style as CSSStyleDeclaration & { webkitLineClamp?: string; webkitBoxOrient?: string };
    const overflow = node.overflow;
    const lineHeight = numberOf(look.lineHeight, node.lineHeight) || 1.2;
    const fontPx = numberOf(look.fontSize, node.fontSize) * uiRuntime().textScale();
    const fits = node.sizing === 'content' ? 0 : Math.max(1, Math.floor(node.rect.height / Math.max(1, fontPx * lineHeight)));
    const lines = node.maxLines > 0 ? node.maxLines : overflow === 'ellipsis' && node.wrap ? fits : 0;
    const clamp = overflow === 'ellipsis' && node.wrap && lines > 0;
    ls.display = clamp ? '-webkit-box' : '';
    ls.webkitBoxOrient = clamp ? 'vertical' : '';
    ls.webkitLineClamp = clamp ? String(lines) : '';
    ls.overflow = overflow === 'visible' && !node.maxLines ? '' : 'hidden';
    ls.textOverflow = overflow === 'ellipsis' && !node.wrap ? 'ellipsis' : '';
    ls.whiteSpace = node.wrap ? '' : textWhiteSpace(false);
    // A line limit without an ellipsis cuts at the last line; any cut keeps to the rect.
    ls.maxHeight = !clamp && node.maxLines > 0 ? `${node.maxLines * lineHeight}em` : overflow === 'visible' ? '' : '100%';
    ls.minWidth = overflow === 'visible' ? '' : '0';
    ls.maxWidth = overflow === 'visible' ? '' : '100%';
}

/** Whether a label overflows its box, by more than a rounding error. */
function labelOverflows(box: HTMLElement, label: HTMLElement): boolean {
    return label.scrollWidth > box.clientWidth + 1 || label.scrollHeight > box.clientHeight + 1
        || label.offsetHeight > box.clientHeight + 1;
}

/**
 * Shrink a Text's font, down to its `minFontSize`, until its label fits its rect: halving the range each try, so a long
 * text costs a handful of layout reads, and only when it or its rect changed.
 */
export function fitText(binding: UIBinding): void {
    const { node, box, label } = binding;
    if (!label || !isUI(node, 'uiText')) return;
    label.style.fontSize = '';
    if (!node.shrinkToFit || node.sizing === 'content' || box.clientWidth === 0 || !labelOverflows(box, label)) return;
    const scale = uiRuntime().textScale();
    let lo = Math.min(node.minFontSize, node.fontSize) * scale;
    let hi = node.fontSize * scale;
    for (let i = 0; i < 7 && hi - lo > 0.5; i++) {
        const mid = (lo + hi) / 2;
        label.style.fontSize = `${mid}px`;
        if (labelOverflows(box, label)) hi = mid; else lo = mid;
    }
    label.style.fontSize = `${lo}px`;
}

function applyBorder(style: CSSStyleDeclaration, node: UINode, look: Look = node.look(null) as Look): void {
    style.borderRadius = radiusCss(look);
    const w = numberOf(look.borderWidth, 0);
    style.border = w > 0 ? `${w}px solid ${cssColor(colorOf(look.borderColor) ?? node.borderColor)}` : '';
}

/** The box's own look: fill (and gradient), border, drop shadow, the transition between looks. */
function applyBox(binding: UIBinding, look: Look, fill = true): void {
    const { node, box } = binding;
    const style = box.style;
    if (fill) style.background = fillCss(look);
    applyBorder(style, node, look);
    binding.shadow = shadowCss(look);
    style.boxShadow = binding.shadow;
    style.transition = transitionCss(node);
}

/**
 * Write one node's resolved geometry to its element. Moves go through `transform: translate3d`, not
 * `left`/`top`, so the browser composites without a layout pass. `opacity` and `display` come from the
 * node's own values, never the resolved ones — the nested DOM already applies the ancestor chain.
 */
function syncLayout(binding: UIBinding, interactive: boolean, editorPick: boolean, view: UIEditorView | null): void {
    const { node, box } = binding;
    const style = box.style;

    if (isUI(node, 'uiRoot') && node.isTopLevelRoot) {
        // A top-level root is positioned in real viewport pixels and carries the scale for its whole
        // subtree; descendants lay out in reference units underneath it. A screen root nested in other UI
        // takes the branch below, like any box: its parent's element already carries the scale.
        const rect = node.rect;
        style.width = `${rect.width}px`;
        style.height = `${rect.height}px`;
        style.transformOrigin = '0 0';
        const plane = node.planeMatrix;
        if (plane) {
            // Non-billboarded world UI: one homography places the whole quad, so it must be anchored at
            // the origin — left/top + scale would fight the matrix.
            style.left = '0';
            style.top = '0';
            style.transform = `matrix3d(${plane.join(',')})`;
        } else {
            style.left = `${node.origin.x}px`;
            style.top = `${node.origin.y}px`;
            style.transform = `scale(${node.scaleFactor})`;
        }
        style.display = node.visible && node.onScreen ? 'block' : 'none';
    } else {
        const rect = node.localRect;
        const [sx, sy] = node.scale2d;
        style.left = '0';
        style.top = '0';
        // A content-sized axis is left to the browser: the DOM owns that axis and reports back
        // (measureContent). The engine must not also dictate its size.
        const contentSized = node.sizing === 'content' && measuredByPage(node);
        const autoX = contentSized && node.anchorMin[0] === node.anchorMax[0];
        const autoY = contentSized && node.anchorMin[1] === node.anchorMax[1];
        style.width = autoX ? 'max-content' : `${rect.width}px`;
        style.height = autoY ? 'max-content' : `${rect.height}px`;
        // Fitting its content up to its Max size: a wrapping Text that fits its words grows until that width, then
        // wraps onto more lines (without one, it grows as wide as its longest line).
        style.maxWidth = autoX && node.maxSize[0] > 0 ? `${node.maxSize[0]}px` : '';
        style.maxHeight = autoY && node.maxSize[1] > 0 ? `${node.maxSize[1]}px` : '';
        let transform = `translate3d(${rect.x}px, ${rect.y}px, 0)`;
        if (node.rotationDeg) transform += ` rotate(${node.rotationDeg}deg)`;
        if (sx !== 1 || sy !== 1) transform += ` scale(${sx}, ${sy})`;
        style.transform = transform;
        style.transformOrigin = `${node.pivot[0] * 100}% ${node.pivot[1] * 100}%`;
        style.display = node.visible && !view?.hidden.has(node.id) ? displayFor(node) : 'none';
    }

    // A world panel drawn into the frame (uiComposite.ts) keeps its elements for the pointer and the focus, unseen.
    binding.composited = interactive && isUI(node, 'uiRoot') && node.composited;
    style.opacity = binding.composited ? '0' : String(numberOf(node.look(null).opacity, node.opacity));
    style.zIndex = String(uiStackIndex(node));
    style.overflow = node.clip ? 'hidden' : '';
    // Interactivity is opt-in per node so a HUD never swallows a click meant for the 3D scene; in
    // Studio every element is clickable, because there a click selects rather than activates. Not a root:
    // a screen root covers the whole viewport, and the camera must still get the empty space. Roots are
    // selected from the tree. A root open as a screen that blocks what is below takes every click over it.
    const blocks = interactive && isUI(node, 'uiRoot') && node.blocksPointer;
    // A locked element lets an authoring click through to what is behind it, as a locked node does in the 3D view.
    const pickable = editorPick && !isUI(node, 'uiRoot') && !view?.locked.has(node.id);
    style.pointerEvents = pickable || ((interactive || !!view?.preview) && node.interactive) || blocks ? 'auto' : 'none';
    const pad = node.effectivePadding;
    style.padding = pad.some(v => v !== 0) ? `${pad[1]}px ${pad[2]}px ${pad[3]}px ${pad[0]}px` : '';
}

/**
 * Feed the browser's measurement of a content-sized element back to the engine. Necessarily one frame
 * behind. The 0.5px threshold is what makes the loop settle instead of oscillating on a sub-pixel
 * difference.
 */
function measureContent(binding: UIBinding): void {
    const { node, box } = binding;
    if (node.sizing !== 'content' || !measuredByPage(node)) return;
    const w = box.offsetWidth;
    const h = box.offsetHeight;
    // Nothing laid out (an ancestor not displayed): keep the last measurement rather than collapse to 0.
    if (w === 0 && h === 0) return;
    // offsetWidth is pre-transform layout px, so it is already in the root's reference units.
    const measured = node.measuredContentSize;
    if (Math.abs(w - measured[0]) > 0.5 || Math.abs(h - measured[1]) > 0.5)
        node.setMeasuredContentSize(w, h);
}

/** Write one node's type-specific content. Only runs when `revision` moved. */
function syncContent(binding: UIBinding, view: UIEditorView | null): void {
    const { node, box } = binding;
    const style = box.style;

    if (isUI(node, 'uiRoot')) return;
    const look = lookOf(node, view);

    if (isUI(node, 'uiText')) {
        writeLabel(binding, node.displayText, node.richText);
        applyTextOverflow(binding, look);
        style.color = cssColor(colorOf(look.textColor) ?? node.tint);
        style.fontSize = textPx(numberOf(look.fontSize, node.fontSize));
        style.fontFamily = typeof look.fontFamily === 'string' ? look.fontFamily : node.fontFamily || '';
        style.fontWeight = String(numberOf(look.fontWeight, node.fontWeight));
        style.textAlign = node.align;
        style.lineHeight = String(numberOf(look.lineHeight, node.lineHeight));
        const spacing = numberOf(look.letterSpacing, node.letterSpacing);
        style.letterSpacing = spacing ? `${spacing}em` : '';
        // A text's shadow is its letters', and its box has no fill of its own.
        style.textShadow = shadowCss(look, true);
        style.transition = transitionCss(node);
        // A `\n` in the text is a hard break (a message body, a menu blurb), wrapping or not.
        style.whiteSpace = textWhiteSpace(node.wrap);
        style.alignItems = node.vAlign === 'top' ? 'flex-start' : node.vAlign === 'bottom' ? 'flex-end' : 'center';
        style.justifyContent = node.align === 'left' ? 'flex-start' : node.align === 'right' ? 'flex-end' : 'center';
        return;
    }

    if (isUI(node, 'uiImage')) {
        const live = isLiveTexture(node.textureId);
        syncLiveCanvas(binding, live ? node.textureId : null);
        const src = live ? '' : textureSrc(node.textureId);
        // A Render Texture not registered yet waits as an image still loading does.
        binding.waitingImage = !!node.textureId && !live && src === '';
        const [u, v, uw, vh] = node.uvRect;
        const region = u !== 0 || v !== 0 || uw !== 1 || vh !== 1;
        const sliced = node.slice.some(s => s > 0);
        // Tiled, a region of a sheet, or nine-sliced: drawn by the box's own background (or border image), which can
        // repeat, crop and slice; otherwise by the <img>, which fits.
        // A camera's picture is drawn in a canvas, which fits as an <img> does and shows the region itself.
        const onBox = !live && (node.fit === 'tile' || region || sliced);
        const rendering = imageRendering(node.textureId);
        style.imageRendering = rendering;
        if (binding.image) {
            binding.image.style.imageRendering = rendering;
            if (binding.image.getAttribute('src') !== src) binding.image.setAttribute('src', src);
            binding.image.style.display = onBox || live ? 'none' : '';
            binding.image.style.objectFit = node.fit === 'tile' ? 'fill' : node.fit;
            binding.image.style.width = '100%';
            binding.image.style.height = '100%';
            // An image's tint contributes its alpha only; CSS cannot multiply by an arbitrary colour.
            binding.image.style.opacity = String(node.tint[3]);
        }
        if (binding.live) {
            const s = binding.live.canvas.style;
            s.imageRendering = rendering;
            s.objectFit = node.fit === 'tile' ? 'fill' : node.fit;
            s.opacity = String(node.tint[3]);
            s.borderRadius = radiusCss(look);
        }
        const url = src ? `url(${JSON.stringify(src)})` : '';
        if (sliced && !live) {
            const [l, t, r, b] = node.slice;
            style.background = '';
            style.borderStyle = 'solid';
            style.borderColor = 'transparent';
            style.borderWidth = `${t}px ${r}px ${b}px ${l}px`;
            style.borderImage = url ? `${url} ${t} ${r} ${b} ${l} fill / ${t}px ${r}px ${b}px ${l}px ${node.fit === 'tile' ? 'round' : 'stretch'}` : '';
            style.borderRadius = '';
        } else {
            style.borderImage = '';
            applyBorder(style, node, look);
            style.backgroundImage = onBox ? url : '';
            style.backgroundRepeat = node.fit === 'tile' && !region ? 'repeat' : 'no-repeat';
            // A region: the sheet scaled so the region fills the box, and moved to it.
            style.backgroundSize = region ? `${100 / Math.max(1e-6, uw)}% ${100 / Math.max(1e-6, vh)}%` : node.fit === 'tile' ? '' : '100% 100%';
            style.backgroundPosition = region
                ? `${uw < 1 ? (u / (1 - uw)) * 100 : 0}% ${vh < 1 ? (v / (1 - vh)) * 100 : 0}%` : '';
        }
        style.opacity = String(node.tint[3] * numberOf(look.opacity, node.opacity));
        return;
    }

    if (isUI(node, 'uiVideo')) {
        // The node's own <video> (it plays it, sound, pause and captions included), put in its box: again when the node
        // opens another video, which is another element.
        const slot = binding.media;
        const video = node.element;
        if (slot) {
            if (slot.firstChild !== video || slot.childNodes.length > (video ? 1 : 0)) slot.replaceChildren(...(video ? [video] : []));
            slot.style.position = 'absolute';
            slot.style.inset = '0';
            slot.style.overflow = 'hidden';
            slot.style.pointerEvents = 'none';
            slot.style.borderRadius = radiusCss(look);
        }
        if (video) {
            video.style.display = 'block';
            video.style.width = '100%';
            video.style.height = '100%';
            video.style.objectFit = node.fit;
        }
        applyBorder(style, node, look);
        style.opacity = String(node.tint[3] * numberOf(look.opacity, node.opacity));
        return;
    }

    if (isUI(node, 'uiButton')) {
        writeLabel(binding, node.displayLabel, false);
        const forced = view?.forced.get(node.id);
        const disabled = forced ? forced === 'disabled' : node.disabled;
        // A style with a block for the state it is in draws that state itself; else the button's own state colours.
        const state = forced ? (forced === 'normal' ? null : forced) : node.lookState;
        const styled = !!state && styleHasState(node, state);
        applyBox(binding, look, false);
        if (styled) style.background = fillCss(look);
        else {
            style.background = disabled ? cssColor(node.disabledTint) : fillCss(look);
            // The hover or pressed colour over the button's own, as a one-colour gradient laid over its fill.
            const overlay = buttonOverlay(node, forced);
            if (overlay) style.background = `linear-gradient(${cssColor(overlay)}, ${cssColor(overlay)}), ${style.background || 'transparent'}`;
        }
        style.cursor = node.disabled ? 'not-allowed' : 'pointer';
        style.alignItems = 'center';
        style.justifyContent = 'center';
        applyLabelLook(style, look);
        return;
    }

    if (isUI(node, 'uiProgressBar')) {
        applyBox(binding, look);
        if (binding.fill) {
            const f = node.fraction;
            const fs = binding.fill.style;
            fs.background = cssColor(node.fillTint);
            fs.position = 'absolute';
            fs.borderRadius = 'inherit';
            // The fill grows from whichever edge the direction names.
            const horizontal = node.direction === 'ltr' || node.direction === 'rtl';
            fs.width = horizontal ? `${f * 100}%` : '100%';
            fs.height = horizontal ? '100%' : `${f * 100}%`;
            fs.left = node.direction === 'rtl' ? 'auto' : '0';
            fs.right = node.direction === 'rtl' ? '0' : 'auto';
            fs.top = node.direction === 'btt' ? 'auto' : '0';
            fs.bottom = node.direction === 'btt' ? '0' : 'auto';
        }
        return;
    }

    if (isUI(node, 'uiSlider')) {
        applyBox(binding, look);
        const f = node.fraction;
        if (binding.fill) {
            const fs = binding.fill.style;
            fs.background = cssColor(node.fillTint);
            fs.position = 'absolute';
            fs.left = '0';
            fs.bottom = '0';
            fs.width = node.vertical ? '100%' : `${f * 100}%`;
            fs.height = node.vertical ? `${f * 100}%` : '100%';
            fs.borderRadius = 'inherit';
        }
        if (binding.knob) {
            const ks = binding.knob.style;
            ks.background = cssColor(node.handleTint);
            ks.position = 'absolute';
            ks.width = ks.height = '14px';
            ks.borderRadius = '50%';
            ks.pointerEvents = 'none';
            if (node.vertical) { ks.left = '50%'; ks.bottom = `calc(${f * 100}% - 7px)`; ks.transform = 'translateX(-50%)'; }
            else { ks.top = '50%'; ks.left = `calc(${f * 100}% - 7px)`; ks.transform = 'translateY(-50%)'; }
        }
        style.cursor = 'pointer';
        return;
    }

    if (isUI(node, 'uiToggle')) {
        applyBox(binding, look, false);
        style.background = cssColor(node.checked ? node.onTint : node.offTint);
        style.alignItems = 'center';
        style.gap = '6px';
        applyLabelLook(style, look);
        style.cursor = 'pointer';
        writeLabel(binding, node.displayLabel, false);
        if (binding.knob) applyCheckBox(binding.knob.style, node.checked, colorOf(look.textColor) ?? [1, 1, 1, 1], node.onTint);
        return;
    }

    if (isUI(node, 'uiTextInput')) {
        applyBox(binding, look);
        if (binding.input) {
            // Never write the field while it is focused: that moves the caret to the end on every
            // keystroke.
            const active = typeof document !== 'undefined' ? document.activeElement : null
            if (active !== binding.input && binding.input.value !== node.value)
                binding.input.value = node.value;
            binding.input.placeholder = node.displayPlaceholder;
            binding.input.readOnly = node.readOnly;
            // The field stops typing at the node's limit; 0 is "no limit", which the DOM spells as no attribute.
            if (node.maxLength > 0) binding.input.maxLength = node.maxLength;
            else binding.input.removeAttribute('maxlength');
            binding.input.type = node.password ? 'password' : 'text';
            const is = binding.input.style;
            is.width = '100%';
            is.height = '100%';
            is.border = 'none';
            is.outline = 'none';
            is.background = 'transparent';
            // A field does not inherit the page's font or colour on its own; the movie painter draws it black.
            is.fontFamily = 'inherit';
            is.color = '#000';
            is.fontSize = textPx(node.fontSize);
            is.padding = '0 6px';
        }
        return;
    }

    if (isUI(node, 'uiKeyCapture')) {
        writeLabel(binding, node.displayText, false);
        applyBox(binding, look);
        style.cursor = 'pointer';
        style.alignItems = 'center';
        style.justifyContent = 'center';
        applyLabelLook(style, look, node.fontSize);
        // Waiting for the key: its text dimmed, so the row reads as listening.
        style.opacity = String(numberOf(look.opacity, node.opacity) * (node.capturing ? 0.75 : 1));
        return;
    }

    // A spacer is empty room in a stack: it draws nothing, whatever an older scene stored as its tint.
    if (isUI(node, 'uiSpacer')) { style.background = ''; return; }

    applyBox(binding, look);
}

/** A Toggle's box, in pixels. */
export const CHECK_BOX_SIZE = 14;

/**
 * A check mark, as an SVG `url()` drawn in `color`: what a checked box shows. Cached by colour, since the sync writes
 * it every time the toggle changes.
 */
const checkMarks = new Map<string, string>();
export function checkMarkUrl(color: string): string {
    let url = checkMarks.get(color);
    if (!url) {
        const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 14 14'><path d='M3 7.4l2.7 2.7L11 4.6' fill='none' stroke='${color}' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'/></svg>`;
        url = `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
        checkMarks.set(color, url);
    }
    return url;
}

/**
 * A Toggle's box: empty, outlined in the label's colour, while off; filled with the label's colour and marked with a
 * check in the toggle's on colour while on. A box only filled reads as an EMPTY check box (a page's own check box is
 * a white square), so the checked state carries a mark.
 */
export function applyCheckBox(ks: CSSStyleDeclaration, checked: boolean, label: UIColor, onTint: UIColor): void {
    ks.width = ks.height = `${CHECK_BOX_SIZE}px`;
    ks.flex = '0 0 auto';
    ks.boxSizing = 'border-box';
    ks.borderRadius = '3px';
    ks.pointerEvents = 'none';
    if (checked) {
        ks.border = `1.5px solid ${cssColor(label)}`;
        ks.backgroundColor = cssColor(label);
        // The mark in the on colour, opaque so it shows against the box whatever the tint's alpha.
        ks.backgroundImage = checkMarkUrl(cssColor([onTint[0], onTint[1], onTint[2], 1]));
        ks.backgroundSize = '100% 100%';
        ks.backgroundRepeat = 'no-repeat';
    } else {
        ks.border = `1.5px solid ${cssColor([label[0], label[1], label[2], label[3] * 0.7])}`;
        ks.backgroundColor = 'transparent';
        ks.backgroundImage = 'none';
    }
}

/** Whether the element's style has a block of its own for `state`. */
function styleHasState(node: UINode, state: string): boolean {
    if (!node.style) return false;
    const look = node.look(state as never) as Look, base = node.look(null) as Look;
    return Object.keys(look).some(k => look[k] !== base[k]);
}

/**
 * A label's colour and face (a button's, a toggle's): its style's, or white in the page's font, at the player's text
 * size. `size` is the element's own font size, when it has one.
 */
function applyLabelLook(style: CSSStyleDeclaration, look: Look, size?: number): void {
    style.color = cssColor(colorOf(look.textColor) ?? [1, 1, 1, 1]);
    style.fontFamily = typeof look.fontFamily === 'string' ? look.fontFamily : '';
    const px = typeof look.fontSize === 'number' ? look.fontSize : size;
    style.fontSize = px !== undefined ? textPx(px) : uiRuntime().textScale() !== 1 ? textPx(UI_FONT.size) : '';
    style.fontWeight = typeof look.fontWeight === 'number' ? String(look.fontWeight) : '';
    style.letterSpacing = typeof look.letterSpacing === 'number' && look.letterSpacing ? `${look.letterSpacing}em` : '';
}

/** The ring round the element holding the focus, drawn while the application runs: light, with a dark edge for any background. */
export const FOCUS_RING = { outline: '2px solid rgba(255, 255, 255, 0.95)', offset: '2px', halo: '0 0 0 4px rgba(0, 0, 0, 0.35)' };

function setAttr(el: HTMLElement, name: string, value: string | null): void {
    if (value === null) { if (el.hasAttribute(name)) el.removeAttribute(name); }
    else if (el.getAttribute(name) !== value) el.setAttribute(name, value);
}

/** What a widget is to assistive tech: its role and state, from the node. Plain elements carry none. */
function syncRole(binding: UIBinding): void {
    const { node, box } = binding;
    let role: string | null = null;
    let disabled: string | null = null, checked: string | null = null, orientation: string | null = null;
    let min: string | null = null, max: string | null = null, now: string | null = null;
    if (isUI(node, 'uiButton')) { role = 'button'; disabled = node.disabled ? 'true' : null; }
    else if (isUI(node, 'uiKeyCapture')) role = 'button';
    else if (isUI(node, 'uiToggle')) { role = 'switch'; checked = String(node.checked); }
    else if (isUI(node, 'uiSlider')) {
        role = 'slider'; orientation = node.vertical ? 'vertical' : 'horizontal';
        min = String(node.min); max = String(node.max); now = String(node.value);
    } else if (isUI(node, 'uiProgressBar')) {
        role = 'progressbar'; min = String(node.min); max = String(node.max); now = String(node.value);
    }
    setAttr(box, 'role', role);
    setAttr(box, 'aria-disabled', disabled);
    setAttr(box, 'aria-checked', checked);
    setAttr(box, 'aria-orientation', orientation);
    setAttr(box, 'aria-valuemin', min);
    setAttr(box, 'aria-valuemax', max);
    setAttr(box, 'aria-valuenow', now);
    // A Text that announces is a live region: assistive tech reads it out as it changes.
    setAttr(box, 'aria-live', isUI(node, 'uiText') && node.announce ? 'polite' : null);
    // Text runs right to left in a right-to-left locale.
    const texty = isUI(node, 'uiText') || isUI(node, 'uiButton') || isUI(node, 'uiToggle') || isUI(node, 'uiTextInput') || isUI(node, 'uiKeyCapture');
    setAttr(box, 'dir', texty && uiRuntime().isRTL() ? 'rtl' : null);
}

/**
 * The focus, while the application runs: the ring on the focused element, and the page's own focus following it (so
 * assistive tech reads what the pad or keys landed on). An element that can take the focus gets `tabindex=-1`:
 * focusable by the page, out of its Tab order, which the focus model keeps instead. The page's focus moves only when
 * the node's does, never every frame, so a click in another panel keeps what it took.
 */
function syncFocus(binding: UIBinding, interactive: boolean, view: UIEditorView | null = null): void {
    const { node, box } = binding;
    syncRole(binding);
    if (!interactive) {
        // Authoring: a look forced to Focused shows the ring's halo; the outline is the selection's, so it is left alone.
        if (view) box.style.boxShadow = [view.forced.get(node.id) === 'focused' ? FOCUS_RING.halo : '', binding.shadow ?? ''].filter(Boolean).join(', ');
        return;
    }
    const style = box.style;
    const focusable = node.acceptsFocus;
    setAttr(box, 'tabindex', focusable ? '-1' : null);
    const ring = node.focused && node.focusVisible;
    style.outline = ring ? FOCUS_RING.outline : focusable ? 'none' : '';
    style.outlineOffset = ring ? FOCUS_RING.offset : '';
    // The ring's halo joins the element's own shadow, never replaces it.
    style.boxShadow = [ring ? FOCUS_RING.halo : '', binding.shadow ?? ''].filter(Boolean).join(', ');

    const doc = typeof document !== 'undefined' ? document : null;
    const editing = isUI(node, 'uiTextInput') && node.editing;
    if (node.focused !== !!binding.hadFocus) {
        binding.hadFocus = node.focused;
        if (node.focused && !editing) box.focus?.({ preventScroll: true });
        else if (!node.focused && doc?.activeElement === box) box.blur?.();
    }
    if (editing !== !!binding.hadEditing && binding.input) {
        binding.hadEditing = editing;
        if (editing && doc?.activeElement !== binding.input) binding.input.focus({ preventScroll: true });
        else if (!editing && doc?.activeElement === binding.input) {
            binding.input.blur();
            // The keyboard leaves the field, the focus stays on it: back to the element, for the next key.
            if (node.focused) box.focus?.({ preventScroll: true });
        }
    }
}

/** Reused across frames so the batched measure pass allocates nothing. */
const pendingMeasure: UIBinding[] = [];

/** The theme each registry last drew with. */
const seenTheme = new WeakMap<UIRegistry, number>();
/** The strings, bindings, text size and direction each registry last drew with. */
const seenText = new WeakMap<UIRegistry, string>();
/** Reused across frames: the Texts to shrink to fit after the frame's writes. */
const pendingFit: UIBinding[] = [];
/** Reused across frames: the world roots' elements, and which of them changed, for the panels drawn into the frame. */
const worldRoots = new Map<string, { node: any; box: HTMLElement }>();
const changedRoots = new Set<string>();

/** The TextureManager.imageRevision each registry last synced against. */
/** Give an image node the canvas a Render Texture's picture is drawn in, beside its <img>; or take it away (null). */
function syncLiveCanvas(binding: UIBinding, id: string | null): void {
    if (binding.live && binding.live.id !== id) { binding.live.canvas.remove(); binding.live = null; }
    if (!id || binding.live || !binding.image) return;
    const canvas = document.createElement('canvas');
    canvas.style.cssText = 'display:block;width:100%;height:100%;pointer-events:none;';
    binding.image.after(canvas);
    binding.live = { id, canvas, version: 0 };
}

/** Draw the latest picture of the Render Texture an image node shows, when there is a newer one. Whether it did. */
function paintLive(binding: UIBinding): boolean {
    const live = binding.live;
    if (!live || !isUI(binding.node, 'uiImage')) return false;
    const picture = renderTexturePicture(live.id);
    if (!picture || !picture.version || picture.version === live.version) return false;
    live.version = picture.version;
    const [u, v, w, h] = binding.node.uvRect;
    const from = picture.canvas;
    const width = Math.max(1, Math.round(from.width * w)), height = Math.max(1, Math.round(from.height * h));
    if (live.canvas.width !== width || live.canvas.height !== height) { live.canvas.width = width; live.canvas.height = height; }
    live.canvas.getContext('2d')?.drawImage(from, from.width * u, from.height * v, from.width * w, from.height * h, 0, 0, width, height);
    return true;
}

const seenImageRevision = new WeakMap<UIRegistry, number>();

/**
 * Bumped whenever the page finishes loading fonts: a face arriving resizes content-sized text with no counter of
 * the node's moving, so it is the one reason to measure an unchanged node again.
 */
let fontEpoch = 0;
let fontsWatched = false;
function currentFontEpoch(): number {
    if (!fontsWatched && typeof document !== 'undefined') {
        fontsWatched = true;
        document.fonts?.addEventListener?.('loadingdone', () => { fontEpoch++; });
    }
    return fontEpoch;
}
const seenFontEpoch = new WeakMap<UIRegistry, number>();

/**
 * Whether a content-sized node needs measuring this frame: something it is drawn from moved, or a font
 * arrived; and it is on screen, since an element that is not displayed measures 0.
 */
export function needsMeasure(node: UINode, authored: boolean, layoutMoved: boolean, fontsMoved: boolean): boolean {
    return node.sizing === 'content' && measuredByPage(node) && (authored || layoutMoved || fontsMoved)
        && node.resolvedVisible && node.onScreen;
}

/**
 * Push one frame of resolved layout and content into the DOM.
 *
 * @param force Re-write every binding regardless of version; needed after a structural re-render has
 *   produced elements no version counter knows about yet.
 */
export function syncUI(
    registry: UIRegistry,
    interactive: boolean,
    force: boolean = false,
    editorPick: boolean = false,
    view: UIEditorView | null = null,
): void {
    // An image that arrived since the last frame: content re-syncs for the bindings that were waiting on one.
    // Nothing else moves their revision, so without this a texture that loads late would never show.
    const imageRevision = TextureManager.Instance.imageRevision;
    const imagesMoved = seenImageRevision.get(registry) !== imageRevision;
    seenImageRevision.set(registry, imageRevision);
    const fonts = currentFontEpoch();
    const fontsMoved = seenFontEpoch.get(registry) !== fonts;
    seenFontEpoch.set(registry, fonts);
    // A new theme redraws every element (any may have a style), and loads the fonts it names.
    const runtime = uiRuntime();
    const theme = runtime.themeVersion();
    const themeMoved = seenTheme.get(registry) !== theme;
    seenTheme.set(registry, theme);
    if (themeMoved) loadThemeFonts();
    // The language, a rebind, the player's text size or the text's direction: every label is written again.
    const text = `${runtime.stringsVersion()}|${InputSystem.instance.bindingsVersion}|${runtime.textScale()}|${runtime.isRTL()}`;
    const textMoved = seenText.get(registry) !== text;
    seenText.set(registry, text);
    for (const binding of registry.values()) {
        const { node } = binding;
        // A node removed from the scene between the last React commit and this frame still has a binding.
        if (!node.scene && !force) continue;

        // `revision` moves on an authored change and drives both paths; `layoutVersion` moves when the
        // solve produced different geometry and drives the layout path only.
        const revision = node.revision;
        const layoutVersion = node.layoutVersion;
        // A key cap shows the device the player last used for its action: drawn again when they change hands.
        const glyphsMoved = !!binding.glyphActions && binding.glyphActions.map(glyphFamily).join(',') !== binding.glyphDevices;
        const authored = force || themeMoved || textMoved || glyphsMoved || revision !== binding.lastRevision;
        const worldRoot = isUI(node, 'uiRoot') && node.space === 'world';
        // A world panel that went into the frame, or came back out of it, shows or hides its own elements.
        const compositeFlip = worldRoot && (interactive && node.composited) !== !!binding.composited;
        const layoutMoved = layoutVersion !== binding.lastLayout || compositeFlip;
        if (interactive && worldRoot) worldRoots.set(node.id, { node, box: binding.box });
        // What a panel drawn into the frame shows changed: its picture is drawn again. Not its own moving about.
        if (interactive && (authored || (layoutMoved && !worldRoot))) {
            const root = compositeRootOf(node);
            if (root) changedRoots.add(root.id);
        }

        if (authored || layoutMoved) {
            syncLayout(binding, interactive, editorPick, view);
            binding.lastLayout = layoutVersion;
            // An ellipsis's line count follows the rect.
            if (!authored && isUI(node, 'uiText') && node.overflow === 'ellipsis' && !node.maxLines) applyTextOverflow(binding, lookOf(node, view));
            if (isUI(node, 'uiText') && node.shrinkToFit) pendingFit.push(binding);
        }
        if (authored) {
            syncContent(binding, view);
            syncFocus(binding, interactive, view);
            binding.lastRevision = revision;
        } else if (imagesMoved && binding.waitingImage) {
            syncContent(binding, view);
        }

        // A camera's picture moves with no change to the node.
        if (binding.live && node.resolvedVisible && node.onScreen && paintLive(binding) && interactive) {
            const root = compositeRootOf(node);
            if (root) changedRoots.add(root.id);
        }

        if (needsMeasure(node, authored, layoutMoved, fontsMoved)) pendingMeasure.push(binding);
    }

    // Measurements must come after every write, never interleaved: reading `offsetWidth` flushes pending
    // layout, so measuring inside the loop above is one forced reflow per content-sized element. Only
    // nodes that changed are measured (needsMeasure); a node's own measurement feeding back moves its
    // layoutVersion, so it is measured once more and settles.
    for (const binding of pendingMeasure) measureContent(binding);
    pendingMeasure.length = 0;
    // Then the texts that shrink to fit, each read against its box as the frame left it.
    for (const binding of pendingFit) fitText(binding);
    pendingFit.length = 0;
    // And the world panels drawn into the frame: each one's picture, from the elements as this frame left them.
    if (interactive || compositeCaptureCount() > 0) stepComposites(worldRoots, changedRoots, interactive);
    worldRoots.clear();
    changedRoots.clear();
}
