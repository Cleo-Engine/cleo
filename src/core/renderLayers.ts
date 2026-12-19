// Render layers: which views draw a node, and which views a light lights. A node is ON a set of render layers (its
// `renderLayers`, inherited down the tree unless it sets its own); a camera RENDERS a set (`Camera.renderMask`) and
// is LIT BY a set (`Camera.lightMask`). A node is drawn in a view when its layers meet the view's render mask, and a
// light lights the view when its layers meet the view's light mask, so one scene can hold a light that only a
// night-vision camera is lit by, and a beam mesh only that camera draws.
//
// Thirty-two of them, named per project (Project Settings > Layers > Render layers), apart from the sixteen collision
// layers: a render layer says what a camera shows, a collision layer what a body touches. The first is the engine's,
// "Default", which every node is on unless it says otherwise, and the only one whose lights bake into probes and
// GI Volumes (render/viewSun.ts).
//
// A leaf module, so the unit suite, Studio and the example tools can all load it.

/** @experimental How many render layers a project has. */
export const RENDER_LAYER_COUNT = 32;

/** @experimental Every bit set: a camera that renders, or is lit by, every layer. */
export const ALL_RENDER_LAYERS = -1;

/** @experimental Layer 1, "Default": what every node is on unless it, or a node above it, says otherwise. */
export const DEFAULT_RENDER_LAYER = 1;

/** @experimental The names a project starts with: "Default", then thirty-one unnamed ("Layer 2" ...). */
export const DEFAULT_RENDER_LAYER_NAMES: readonly string[] = Object.freeze([
    'Default', ...Array.from({ length: RENDER_LAYER_COUNT - 1 }, () => ''),
]);

/** @experimental Longest name a render layer may have. */
export const RENDER_LAYER_NAME_MAX = 32;

/** @experimental The bit of the render layer at `index` (0-based: layer 1 is index 0). Layer 32 is the sign bit. */
export function renderLayerBit(index: number): number {
    return Number.isInteger(index) && index >= 0 && index < RENDER_LAYER_COUNT ? (1 << index) | 0 : 0;
}

/** @experimental Whether `mask` holds every render layer. */
export function isAllRenderLayers(mask: number): boolean {
    return (mask | 0) === ALL_RENDER_LAYERS;
}

/** @experimental Whether a node on `layers` is seen by a view with `mask` (or a light on `layers` lights it). */
export function renderLayersMeet(layers: number, mask: number): boolean {
    return (layers & mask) !== 0;
}

/** @experimental A mask as an int32: what is stored and compared (every layer on is -1). */
export function storedRenderMask(mask: number): number {
    return Number.isFinite(mask) ? mask | 0 : ALL_RENDER_LAYERS;
}

/** @experimental The name shown for the render layer at `index`: the project's, or "Layer N" for an unnamed one. */
export function renderLayerLabel(names: readonly string[] | null | undefined, index: number): string {
    const name = index === 0 ? DEFAULT_RENDER_LAYER_NAMES[0] : names?.[index]?.trim();
    return name || `Layer ${index + 1}`;
}

/**
 * @experimental A stored name table read tolerantly: always {@link RENDER_LAYER_COUNT} strings, the first "Default", the rest
 * trimmed to {@link RENDER_LAYER_NAME_MAX} characters (anything else becomes unnamed).
 */
export function normalizeRenderLayerNames(raw: unknown): string[] {
    const list = Array.isArray(raw) ? raw : [];
    return Array.from({ length: RENDER_LAYER_COUNT }, (_, i) => {
        if (i === 0) return DEFAULT_RENDER_LAYER_NAMES[0];
        const v = list[i];
        return typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, RENDER_LAYER_NAME_MAX) : '';
    });
}

/** @experimental The bit of the layer called `name` in `names` (case-insensitive; "Layer 7" names layer 7 whatever it is called), or 0. */
export function renderLayerByName(names: readonly string[] | null | undefined, name: string): number {
    const want = name.trim().toLowerCase();
    if (!want) return 0;
    for (let i = 0; i < RENDER_LAYER_COUNT; i++) if (renderLayerLabel(names, i).toLowerCase() === want) return renderLayerBit(i);
    const numbered = /^layer\s+(\d+)$/.exec(want);
    return numbered ? renderLayerBit(Number(numbered[1]) - 1) : 0;
}

/** @experimental The labels of the render layers `mask` holds, in order. */
export function renderLayerLabelsOf(names: readonly string[] | null | undefined, mask: number): string[] {
    const out: string[] = [];
    for (let i = 0; i < RENDER_LAYER_COUNT; i++) if (mask & renderLayerBit(i)) out.push(renderLayerLabel(names, i));
    return out;
}

// The project's names, for the lookups scripts make by name. Studio and the player set them from the project's
// settings; every engine in the page shares them, as they share the project.
let projectNames: string[] = normalizeRenderLayerNames(null);

/** @experimental Name the project's render layers (Project Settings > Layers > Render layers): index 0 is layer 1. */
export function setRenderLayerNames(names: readonly string[] | null | undefined): void {
    projectNames = normalizeRenderLayerNames(names);
}

/** @experimental The project's render layer names, index 0 being layer 1 (unnamed layers are ''). */
export function renderLayerNames(): readonly string[] {
    return projectNames;
}

/**
 * @experimental The bit of the project's render layer called `name`, for a node's `renderLayers` or a camera's masks:
 * `camera.renderMask |= renderLayer('Night vision')`. "Layer 7" names layer 7 whatever it is called; an unknown name
 * is 0 (no layer).
 */
export function renderLayer(name: string): number {
    return renderLayerByName(projectNames, name);
}

/** @experimental The bits of every named render layer, or'ed: `renderLayers('Default', 'IR')`. Unknown names add nothing. */
export function renderLayerMask(...names: string[]): number {
    let mask = 0;
    for (const name of names) mask |= renderLayer(name);
    return mask;
}
