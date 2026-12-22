// The engine's vertex layouts as data, because a WebGPU pipeline is handed the whole layout up front
// and cannot recover it by reflecting a linked program. Pure functions — no context, no GL enums.

import type { VertexBufferLayout, VertexAttribute, VertexFormat } from './types';
import { vertexFormatSize } from './types';

/** One attribute of the standard interleaved model vertex, in the order `Geometry.getData()` emits. */
interface ModelAttribute {
    /** Canonical name, as the shaders declare it. */
    readonly name: string;
    /** Position in the interleaved buffer. Not a shader location — that is per-program. */
    readonly order: number;
    readonly format: VertexFormat;
    /** Alternative spellings accepted from reflected shader attributes. */
    readonly aliases: readonly string[];
}

/**
 * The canonical interleaved model vertex: position, normal, uv, tangent, bitangent. This ORDER is the
 * source of truth, never the shader's reflected enumeration, which is driver-dependent.
 */
export const MODEL_ATTRIBUTES: readonly ModelAttribute[] = [
    { name: 'a_position',  order: 0, format: 'float32x3', aliases: ['position'] },
    { name: 'a_normal',    order: 1, format: 'float32x3', aliases: ['normal'] },
    { name: 'a_texCoord',  order: 2, format: 'float32x2', aliases: ['texCoord', 'a_uv', 'uv'] },
    { name: 'a_tangent',   order: 3, format: 'float32x3', aliases: ['tangent'] },
    { name: 'a_bitangent', order: 4, format: 'float32x3', aliases: ['bitangent'] },
];

/** Every accepted spelling mapped to its canonical attribute. */
const BY_NAME: ReadonlyMap<string, ModelAttribute> = (() => {
    const map = new Map<string, ModelAttribute>();
    for (const attribute of MODEL_ATTRIBUTES) {
        map.set(attribute.name, attribute);
        for (const alias of attribute.aliases) map.set(alias, attribute);
    }
    return map;
})();

/** Whether `name` is one of the standard model attributes (under any accepted spelling). */
export function isModelAttribute(name: string): boolean { return BY_NAME.has(name); }

/**
 * The lightmap uv set (Geometry.lightmapUVs) as the static G-buffer program declares it: in a vertex buffer of
 * its own (Mesh.lightmapBuffer), never part of the interleaved vertex, so no program's stride depends on it.
 */
export const LIGHTMAP_UV_ATTRIBUTE = 'a_texCoord1';

/** The lightmap uv buffer's layout at the location a program declares it, or null for a program that does not. */
export function lightmapUvLayout(attributes: readonly ReflectedAttribute[]): VertexBufferLayout | null {
    const declared = attributes.find(a => a.name === LIGHTMAP_UV_ATTRIBUTE);
    if (!declared) return null;
    return {
        arrayStride: 8,
        stepMode: 'vertex',
        attributes: [{ name: LIGHTMAP_UV_ATTRIBUTE, shaderLocation: declared.location, offset: 0, format: 'float32x2' }],
    };
}

/**
 * An Element Model batch's per-vertex element look (graphics/elementStates.ts), as the element programs declare it:
 * four normalized bytes a vertex, in a vertex buffer of its own, never part of the interleaved vertex.
 */
export const ELEMENT_STATE_ATTRIBUTE = 'a_elementState';

/** The element state buffer's layout at the location a program declares it, or null for a program that does not. */
export function elementStateLayout(attributes: readonly ReflectedAttribute[]): VertexBufferLayout | null {
    const declared = attributes.find(a => a.name === ELEMENT_STATE_ATTRIBUTE);
    if (!declared) return null;
    return {
        arrayStride: 4,
        stepMode: 'vertex',
        attributes: [{ name: ELEMENT_STATE_ATTRIBUTE, shaderLocation: declared.location, offset: 0, format: 'unorm8x4' }],
    };
}

/**
 * A morphing mesh's morph result (render/morphs.ts): position delta then normal delta, 24 bytes a vertex, in a
 * buffer of its own at slot 3 of every skinned pipeline; the velocity programs read LAST frame's from slot 4.
 * Never part of the interleaved vertex.
 */
export const MORPH_POSITION_ATTRIBUTE = 'a_morphPosition';
export const MORPH_NORMAL_ATTRIBUTE = 'a_morphNormal';
export const PREV_MORPH_POSITION_ATTRIBUTE = 'a_prevMorphPosition';
/** Bytes a vertex in a morph result buffer. */
export const MORPH_RESULT_STRIDE = 24;
/** The vertex slots the morph results bind at, after the model vertex (0) and the two bone buffers (1, 2). */
export const MORPH_SLOT = 3;
export const PREV_MORPH_SLOT = 4;

/**
 * The morph result layouts at the locations a program declares them: slot 3 (this frame's position and normal
 * deltas, whichever the program reads) and, for a program that reads it, slot 4 (last frame's position delta).
 * Empty for a program that reads no morphs.
 */
export function morphLayouts(attributes: readonly ReflectedAttribute[]): VertexBufferLayout[] {
    const at = (name: string) => attributes.find(a => a.name === name)?.location;
    const position = at(MORPH_POSITION_ATTRIBUTE), normal = at(MORPH_NORMAL_ATTRIBUTE), prev = at(PREV_MORPH_POSITION_ATTRIBUTE);
    const current: VertexAttribute[] = [];
    if (position !== undefined) current.push({ name: MORPH_POSITION_ATTRIBUTE, shaderLocation: position, offset: 0, format: 'float32x3' });
    if (normal !== undefined) current.push({ name: MORPH_NORMAL_ATTRIBUTE, shaderLocation: normal, offset: 12, format: 'float32x3' });
    if (!current.length) return [];
    const out: VertexBufferLayout[] = [{ arrayStride: MORPH_RESULT_STRIDE, stepMode: 'vertex', attributes: current }];
    if (prev !== undefined)
        out.push({ arrayStride: MORPH_RESULT_STRIDE, stepMode: 'vertex',
                   attributes: [{ name: PREV_MORPH_POSITION_ATTRIBUTE, shaderLocation: prev, offset: 0, format: 'float32x3' }] });
    return out;
}

/** The attributes that ride in buffers of their own, never packed into the interleaved model vertex. */
const SEPARATE_ATTRIBUTES = new Set([MORPH_POSITION_ATTRIBUTE, MORPH_NORMAL_ATTRIBUTE, PREV_MORPH_POSITION_ATTRIBUTE, ELEMENT_STATE_ATTRIBUTE]);

/**
 * The `Geometry.getData()` attribute names a program's reflected attributes ask for, in canonical order.
 *
 * `ModelNode.initializeModel` uses it to pack the upload. It lives here rather than inline there so
 * that anything else needing to know the layout reads the same derivation — the stride is not constant
 * (a position-and-uv program packs to 20 bytes, a full PBR one to 56) and a mismatch walks every
 * third vertex.
 */
export function geometryAttributesFor(shaderAttributes: readonly { name: string }[]): string[] {
    const GEOMETRY_NAME: Record<string, string> = {
        a_position: 'position', a_normal: 'normal', a_texCoord: 'uv',
        a_tangent: 'tangent', a_bitangent: 'bitangent',
    };
    const out: string[] = [];
    for (const attribute of shaderAttributes) {
        // Its own buffer, never packed (see LIGHTMAP_UV_ATTRIBUTE), as are a morph's results.
        if (attribute.name === LIGHTMAP_UV_ATTRIBUTE || SEPARATE_ATTRIBUTES.has(attribute.name)) continue;
        const canonical = BY_NAME.get(attribute.name);
        if (!canonical) throw new Error(`Attribute ${attribute.name} not supported`);
        out.push(GEOMETRY_NAME[canonical.name]);
    }
    return out;
}

/** A shader attribute as `Shader` reflects it back from the linked program. */
export interface ReflectedAttribute {
    name: string;
    location: number;
}

/**
 * The full 14-float, 56-byte model vertex — what `createAnimated` writes. Locations follow canonical
 * order; a program that assigns them differently goes through {@link packedModelLayout}.
 */
export const MODEL_VERTEX_LAYOUT: VertexBufferLayout = buildLayout(
    MODEL_ATTRIBUTES.map((attribute, index) => ({ name: attribute.name, location: index })),
);

/**
 * The packed layout for whichever standard attributes a program declares — the stride is not constant,
 * a position-and-uv program packs to 20 bytes. Unknown names are dropped; survivors keep canonical order.
 */
export function packedModelLayout(attributes: readonly ReflectedAttribute[]): VertexBufferLayout {
    return buildLayout(attributes);
}

function buildLayout(attributes: readonly ReflectedAttribute[]): VertexBufferLayout {
    const known: { attribute: ModelAttribute; location: number }[] = [];
    // Keep the first of two spellings of one attribute, so the stride cannot double.
    const seen = new Set<string>();
    for (const reflected of attributes) {
        const attribute = BY_NAME.get(reflected.name);
        if (!attribute || seen.has(attribute.name)) continue;
        seen.add(attribute.name);
        known.push({ attribute, location: reflected.location });
    }
    known.sort((a, b) => a.attribute.order - b.attribute.order);

    const out: VertexAttribute[] = [];
    let offset = 0;
    for (const { attribute, location } of known) {
        out.push({ name: attribute.name, shaderLocation: location, offset, format: attribute.format });
        offset += vertexFormatSize(attribute.format);
    }
    return { arrayStride: offset, stepMode: 'vertex', attributes: out };
}

/**
 * The shared fullscreen quad: position then uv, 20 bytes. Returns a LIST so it can be empty — a stage
 * declaring no vertex attributes must get no layout, and WebGPU rejects a zero-stride one.
 */
export function screenQuadLayout(attributes: readonly ReflectedAttribute[]): VertexBufferLayout[] {
    const layout = buildLayout(attributes);
    return layout.attributes.length > 0 ? [layout] : [];
}

/**
 * Per-instance model matrix, spread across four consecutive slots — neither API has a mat4 vertex
 * format. `baseLocation` is 5 for every current caller, immediately after the five model attributes.
 */
export function instanceMatrixLayout(baseLocation: number = 5): VertexBufferLayout {
    const attributes: VertexAttribute[] = [];
    for (let row = 0; row < 4; row++) {
        attributes.push({
            name: `a_instanceMatrix${row}`,
            shaderLocation: baseLocation + row,
            offset: row * 16,
            format: 'float32x4',
        });
    }
    return { arrayStride: 64, stepMode: 'instance', attributes };
}

/**
 * Bone indices, in a buffer of their own. Integers, so they bind with `vertexAttribIPointer` rather
 * than the float path.
 */
export const BONE_INDEX_LAYOUT: VertexBufferLayout = {
    arrayStride: 16,
    stepMode: 'vertex',
    attributes: [{ name: 'a_boneIds', shaderLocation: 0, offset: 0, format: 'sint32x4' }],
};

export const BONE_WEIGHT_LAYOUT: VertexBufferLayout = {
    arrayStride: 16,
    stepMode: 'vertex',
    attributes: [{ name: 'a_weights', shaderLocation: 0, offset: 0, format: 'float32x4' }],
};

/**
 * The two bone layouts at the locations a program declares them, or null for a non-skinned program.
 * Locations are NOT fixed: the lit families use 5 and 6, the unlit Basic family 2 and 3.
 */
export function boneLayouts(attributes: readonly ReflectedAttribute[]): [VertexBufferLayout, VertexBufferLayout] | null {
    let indices = -1, weights = -1;
    for (const attribute of attributes) {
        if (attribute.name === 'a_boneIds') indices = attribute.location;
        else if (attribute.name === 'a_weights') weights = attribute.location;
    }
    if (indices < 0 || weights < 0) return null;
    return [
        { ...BONE_INDEX_LAYOUT, attributes: [{ ...BONE_INDEX_LAYOUT.attributes[0], shaderLocation: indices }] },
        { ...BONE_WEIGHT_LAYOUT, attributes: [{ ...BONE_WEIGHT_LAYOUT.attributes[0], shaderLocation: weights }] },
    ];
}

/**
 * The interleaved model vertex, read by a program that may declare only part of it. `builtWith` is the
 * program the BUFFER was packed for and owns the stride; `drawnBy` supplies only the shader locations.
 */
export function modelVertexLayout(drawnBy: readonly ReflectedAttribute[],
                                  builtWith?: readonly ReflectedAttribute[] | null): VertexBufferLayout {
    const base = builtWith ? packedModelLayout(builtWith) : MODEL_VERTEX_LAYOUT;
    // Reflected names vary in spelling (`uv` vs `a_texCoord`); match through the canonical table.
    const declared = new Map<string, number>();
    for (const attribute of drawnBy) {
        const canonical = BY_NAME.get(attribute.name);
        if (canonical) declared.set(canonical.name, attribute.location);
    }
    return {
        ...base,
        attributes: base.attributes
            .filter(a => declared.has(a.name))
            .map(a => ({ ...a, shaderLocation: declared.get(a.name) as number })),
    };
}

/**
 * What an Element Model batch's quantized vertex buffer is `builtFor` (Model.vertexProgram): no program's name, since no
 * program's attributes say how it is packed. Written by elements/quantizedVertices.ts.
 */
export const QUANTIZED_ELEMENT_VERTEX = 'pbrElement:quantized';

/** The quantized element vertex at the locations a program declares: whatever it reads as floats arrives as floats. */
export function quantizedElementLayout(drawnBy: readonly ReflectedAttribute[]): VertexBufferLayout {
    const attributes: VertexAttribute[] = [];
    for (const { name, location } of drawnBy) {
        const canonical = BY_NAME.get(name)?.name;
        if (canonical === 'a_position') attributes.push({ name: canonical, shaderLocation: location, offset: 0, format: 'unorm16x4' });
        else if (canonical === 'a_normal') attributes.push({ name: canonical, shaderLocation: location, offset: 8, format: 'snorm8x4' });
    }
    return { arrayStride: 12, stepMode: 'vertex', attributes };
}

/**
 * The tilemap chunk vertex: position.xy | uv.xy | colour.rgba | frame | shadow, 40-byte stride. Locations are fixed
 * here rather than reflected, matching the explicit `@location`s in tilemap.wgsl and tilemapLit.wgsl. `a_frame`
 * is the cell's turn (TileMesh `frameCode`) and `a_shadow` how much 2D shadows darken it (TileMeta.shadowIntensity),
 * which only the lit program reads: its normal map's axes, and the Light Occluder 2Ds' shadows.
 */
export const TILE_VERTEX_LAYOUT: VertexBufferLayout = {
    arrayStride: 40,
    stepMode: 'vertex',
    attributes: [
        { name: 'a_position', shaderLocation: 0, offset: 0,  format: 'float32x2' },
        { name: 'a_uv',       shaderLocation: 1, offset: 8,  format: 'float32x2' },
        { name: 'a_color',    shaderLocation: 2, offset: 16, format: 'float32x4' },
        { name: 'a_frame',    shaderLocation: 3, offset: 32, format: 'float32' },
        { name: 'a_shadow',   shaderLocation: 4, offset: 36, format: 'float32' },
    ],
};

/**
 * A line's, trail's or 2D shape's vertex (src/core/ribbon.ts RIBBON_VERTEX_FLOATS), at the locations
 * chunks/ribbonVertex.wgsl declares: the path's point, its direction there, (across, along, half-width), the colour, and
 * (metres along, fraction of the whole, v).
 */
export const RIBBON_VERTEX_LAYOUT: VertexBufferLayout = {
    arrayStride: 64,
    stepMode: 'vertex',
    attributes: [
        { name: 'a_centre',    shaderLocation: 0, offset: 0,  format: 'float32x3' },
        { name: 'a_direction', shaderLocation: 1, offset: 12, format: 'float32x3' },
        { name: 'a_offset',    shaderLocation: 2, offset: 24, format: 'float32x3' },
        { name: 'a_color',     shaderLocation: 3, offset: 36, format: 'float32x4' },
        { name: 'a_uv',        shaderLocation: 4, offset: 52, format: 'float32x3' },
    ],
};
