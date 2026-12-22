// The RHI's string vocabulary translated into WebGL2's numeric enums. The constants are literals, not
// reads off a context, which keeps the whole translation layer testable without one.

import type {
    PrimitiveTopology, CompareFunction, BlendFactor, BlendOperation, CullMode, FrontFace,
    AddressMode, FilterMode, IndexFormat, TextureFormat, TextureDimension, VertexFormat,
    BufferUsageFlags,
} from '../types';
import { BufferUsage } from '../types';

// ------------------------------------------------------------------------------------------------
// Raw WebGL2 enum values
// ------------------------------------------------------------------------------------------------

const GL = {
    // Primitive topology
    POINTS: 0x0000, LINES: 0x0001, LINE_STRIP: 0x0003, TRIANGLES: 0x0004, TRIANGLE_STRIP: 0x0005,

    // Depth / stencil comparison
    NEVER: 0x0200, LESS: 0x0201, EQUAL: 0x0202, LEQUAL: 0x0203,
    GREATER: 0x0204, NOTEQUAL: 0x0205, GEQUAL: 0x0206, ALWAYS: 0x0207,

    // Blend factors
    ZERO: 0, ONE: 1,
    SRC_COLOR: 0x0300, ONE_MINUS_SRC_COLOR: 0x0301,
    SRC_ALPHA: 0x0302, ONE_MINUS_SRC_ALPHA: 0x0303,
    DST_ALPHA: 0x0304, ONE_MINUS_DST_ALPHA: 0x0305,
    DST_COLOR: 0x0306, ONE_MINUS_DST_COLOR: 0x0307,

    // Blend equations
    FUNC_ADD: 0x8006, MIN: 0x8007, MAX: 0x8008,
    FUNC_SUBTRACT: 0x800A, FUNC_REVERSE_SUBTRACT: 0x800B,

    // Face culling / winding
    FRONT: 0x0404, BACK: 0x0405, FRONT_AND_BACK: 0x0408,
    CW: 0x0900, CCW: 0x0901,

    // Filtering
    NEAREST: 0x2600, LINEAR: 0x2601,
    NEAREST_MIPMAP_NEAREST: 0x2700, LINEAR_MIPMAP_NEAREST: 0x2701,
    NEAREST_MIPMAP_LINEAR: 0x2702, LINEAR_MIPMAP_LINEAR: 0x2703,

    // Wrapping
    REPEAT: 0x2901, CLAMP_TO_EDGE: 0x812F, MIRRORED_REPEAT: 0x8370,

    // Data types
    BYTE: 0x1400, UNSIGNED_BYTE: 0x1401, SHORT: 0x1402, UNSIGNED_SHORT: 0x1403,
    INT: 0x1404, UNSIGNED_INT: 0x1405, FLOAT: 0x1406, HALF_FLOAT: 0x140B,
    UNSIGNED_INT_24_8: 0x84FA,

    // Texture targets
    TEXTURE_2D: 0x0DE1, TEXTURE_3D: 0x806F, TEXTURE_CUBE_MAP: 0x8513, TEXTURE_2D_ARRAY: 0x8C1A,

    // Pixel formats
    DEPTH_COMPONENT: 0x1902, RED: 0x1903, RGBA: 0x1908,

    // Buffer targets and usage hints
    ARRAY_BUFFER: 0x8892, ELEMENT_ARRAY_BUFFER: 0x8893, UNIFORM_BUFFER: 0x8A11,
    COPY_READ_BUFFER: 0x8F36, COPY_WRITE_BUFFER: 0x8F37,
    STATIC_DRAW: 0x88E4, DYNAMIC_DRAW: 0x88E8, STREAM_DRAW: 0x88E0,

    // Sized internal formats
    R8: 0x8229, R16F: 0x822D,
    RGBA8: 0x8058, SRGB8_ALPHA8: 0x8C43, RGBA16F: 0x881A, RGBA32F: 0x8814,
    DEPTH_COMPONENT24: 0x81A6, DEPTH_COMPONENT32F: 0x8CAC,

    // Compressed internal formats. Each is valid only once its extension was asked for (getExtension enables it),
    // which is why they live here as numbers rather than read off the extension objects.
    COMPRESSED_RGBA_S3TC_DXT1_EXT: 0x83F1, COMPRESSED_RGBA_S3TC_DXT5_EXT: 0x83F3,
    COMPRESSED_RED_RGTC1_EXT: 0x8DBB, COMPRESSED_RED_GREEN_RGTC2_EXT: 0x8DBD,
    COMPRESSED_RGBA_BPTC_UNORM_EXT: 0x8E8C, COMPRESSED_RGB_BPTC_UNSIGNED_FLOAT_EXT: 0x8E8F,
    COMPRESSED_R11_EAC: 0x9270, COMPRESSED_RG11_EAC: 0x9272,
    COMPRESSED_RGB8_ETC2: 0x9274, COMPRESSED_RGBA8_ETC2_EAC: 0x9278,
    COMPRESSED_RGBA_ASTC_4x4_KHR: 0x93B0,
} as const;

/** The raw table, exported so a live-context check can diff it against the real thing. */
export const GL_ENUMS = GL;

// ------------------------------------------------------------------------------------------------
// Pipeline state
// ------------------------------------------------------------------------------------------------

const TOPOLOGY: Readonly<Record<PrimitiveTopology, number>> = {
    'point-list': GL.POINTS,
    'line-list': GL.LINES,
    'line-strip': GL.LINE_STRIP,
    'triangle-list': GL.TRIANGLES,
    'triangle-strip': GL.TRIANGLE_STRIP,
};
export function glTopology(topology: PrimitiveTopology): number { return TOPOLOGY[topology]; }


const COMPARE: Readonly<Record<CompareFunction, number>> = {
    'never': GL.NEVER, 'less': GL.LESS, 'equal': GL.EQUAL, 'less-equal': GL.LEQUAL,
    'greater': GL.GREATER, 'not-equal': GL.NOTEQUAL, 'greater-equal': GL.GEQUAL, 'always': GL.ALWAYS,
};
export function glCompare(compare: CompareFunction): number { return COMPARE[compare]; }

const BLEND_FACTOR: Readonly<Record<BlendFactor, number>> = {
    'zero': GL.ZERO, 'one': GL.ONE,
    'src': GL.SRC_COLOR, 'one-minus-src': GL.ONE_MINUS_SRC_COLOR,
    'src-alpha': GL.SRC_ALPHA, 'one-minus-src-alpha': GL.ONE_MINUS_SRC_ALPHA,
    'dst': GL.DST_COLOR, 'one-minus-dst': GL.ONE_MINUS_DST_COLOR,
    'dst-alpha': GL.DST_ALPHA, 'one-minus-dst-alpha': GL.ONE_MINUS_DST_ALPHA,
};
export function glBlendFactor(factor: BlendFactor): number { return BLEND_FACTOR[factor]; }

const BLEND_OP: Readonly<Record<BlendOperation, number>> = {
    'add': GL.FUNC_ADD, 'subtract': GL.FUNC_SUBTRACT, 'reverse-subtract': GL.FUNC_REVERSE_SUBTRACT,
    'min': GL.MIN, 'max': GL.MAX,
};
export function glBlendOperation(operation: BlendOperation): number { return BLEND_OP[operation]; }

/**
 * The side to cull, or null for none — `'none'` is `gl.disable(CULL_FACE)`, so the caller must branch.
 * Returns the SIDE, not a GL enum: evaluating `gl.BACK` at a call site is fatal without a context.
 */
export function glCullMode(cull: CullMode): 'front' | 'back' | null {
    return cull === 'none' ? null : cull;
}

export function glFrontFace(face: FrontFace): number { return face === 'cw' ? GL.CW : GL.CCW; }

// ------------------------------------------------------------------------------------------------
// Samplers
// ------------------------------------------------------------------------------------------------

const ADDRESS_MODE: Readonly<Record<AddressMode, number>> = {
    'clamp-to-edge': GL.CLAMP_TO_EDGE, 'repeat': GL.REPEAT, 'mirror-repeat': GL.MIRRORED_REPEAT,
};
export function glAddressMode(mode: AddressMode): number { return ADDRESS_MODE[mode]; }

/** Magnification filter, which has no mip component. */
export function glMagFilter(filter: FilterMode): number {
    return filter === 'nearest' ? GL.NEAREST : GL.LINEAR;
}

/**
 * Minification filter, folding the mip filter in — WebGL2 has one enum for both halves. A `mipmap` of
 * null means no mip chain and collapses to the plain filter.
 */
export function glMinFilter(filter: FilterMode, mipmap: FilterMode | null): number {
    if (mipmap === null) return filter === 'nearest' ? GL.NEAREST : GL.LINEAR;
    if (filter === 'nearest')
        return mipmap === 'nearest' ? GL.NEAREST_MIPMAP_NEAREST : GL.NEAREST_MIPMAP_LINEAR;
    return mipmap === 'nearest' ? GL.LINEAR_MIPMAP_NEAREST : GL.LINEAR_MIPMAP_LINEAR;
}

// ------------------------------------------------------------------------------------------------
// Buffers and textures
// ------------------------------------------------------------------------------------------------

export function glIndexType(format: IndexFormat): number {
    return format === 'uint16' ? GL.UNSIGNED_SHORT : GL.UNSIGNED_INT;
}

export function indexByteSize(format: IndexFormat): number { return format === 'uint16' ? 2 : 4; }

const TEXTURE_TARGET: Readonly<Record<TextureDimension, number>> = {
    '2d': GL.TEXTURE_2D, '2d-array': GL.TEXTURE_2D_ARRAY, '3d': GL.TEXTURE_3D, 'cube': GL.TEXTURE_CUBE_MAP,
};
export function glTextureTarget(dimension: TextureDimension): number { return TEXTURE_TARGET[dimension]; }

/**
 * The (internalFormat, format, type) triple WebGL2 needs for every texture allocation. A compressed format has
 * only its internal format (`format` and `type` are 0): its bytes go through compressedTexSubImage2D, never texImage.
 */
export interface GlTextureFormat {
    readonly internalFormat: number;
    readonly format: number;
    readonly type: number;
    readonly compressed?: boolean;
}

const compressed = (internalFormat: number): GlTextureFormat => ({ internalFormat, format: 0, type: 0, compressed: true });

const TEXTURE_FORMAT: Readonly<Record<Exclude<TextureFormat, 'bgra8unorm'>, GlTextureFormat>> = {
    'r8unorm':         { internalFormat: GL.R8,                format: GL.RED,             type: GL.UNSIGNED_BYTE },
    'r16float':        { internalFormat: GL.R16F,              format: GL.RED,             type: GL.FLOAT },
    'rgba8unorm':      { internalFormat: GL.RGBA8,             format: GL.RGBA,            type: GL.UNSIGNED_BYTE },
    'rgba8unorm-srgb': { internalFormat: GL.SRGB8_ALPHA8,      format: GL.RGBA,            type: GL.UNSIGNED_BYTE },
    'rgba16float':     { internalFormat: GL.RGBA16F,           format: GL.RGBA,            type: GL.FLOAT },
    'rgba32float':     { internalFormat: GL.RGBA32F,           format: GL.RGBA,            type: GL.FLOAT },
    'depth24plus':     { internalFormat: GL.DEPTH_COMPONENT24, format: GL.DEPTH_COMPONENT, type: GL.UNSIGNED_INT },
    'depth32float':    { internalFormat: GL.DEPTH_COMPONENT32F, format: GL.DEPTH_COMPONENT, type: GL.FLOAT },
    'bc1-rgba-unorm':  compressed(GL.COMPRESSED_RGBA_S3TC_DXT1_EXT),
    'bc3-rgba-unorm':  compressed(GL.COMPRESSED_RGBA_S3TC_DXT5_EXT),
    'bc4-r-unorm':     compressed(GL.COMPRESSED_RED_RGTC1_EXT),
    'bc5-rg-unorm':    compressed(GL.COMPRESSED_RED_GREEN_RGTC2_EXT),
    'bc6h-rgb-ufloat': compressed(GL.COMPRESSED_RGB_BPTC_UNSIGNED_FLOAT_EXT),
    'bc7-rgba-unorm':  compressed(GL.COMPRESSED_RGBA_BPTC_UNORM_EXT),
    'etc2-rgb8unorm':  compressed(GL.COMPRESSED_RGB8_ETC2),
    'etc2-rgba8unorm': compressed(GL.COMPRESSED_RGBA8_ETC2_EAC),
    'eac-r11unorm':    compressed(GL.COMPRESSED_R11_EAC),
    'eac-rg11unorm':   compressed(GL.COMPRESSED_RG11_EAC),
    'astc-4x4-unorm':  compressed(GL.COMPRESSED_RGBA_ASTC_4x4_KHR),
};

/**
 * The extension that enables each compressed format on WebGL2. BC is three extensions (S3TC for BC1-3, RGTC for
 * BC4-5, BPTC for BC6H-7), so a device may have some BC formats and not others.
 */
export const GL_COMPRESSION_EXTENSIONS: Readonly<Record<string, readonly TextureFormat[]>> = {
    WEBGL_compressed_texture_s3tc: ['bc1-rgba-unorm', 'bc3-rgba-unorm'],
    EXT_texture_compression_rgtc: ['bc4-r-unorm', 'bc5-rg-unorm'],
    EXT_texture_compression_bptc: ['bc6h-rgb-ufloat', 'bc7-rgba-unorm'],
    WEBGL_compressed_texture_etc: ['etc2-rgb8unorm', 'etc2-rgba8unorm', 'eac-r11unorm', 'eac-rg11unorm'],
    WEBGL_compressed_texture_astc: ['astc-4x4-unorm'],
};

/**
 * Translate an RHI format for `texImage2D` / `texStorage2D`. Throws for `bgra8unorm` — WebGL2 has no
 * BGRA internal format, and substituting RGBA8 would turn a misrouted format into a channel swap.
 */
export function glTextureFormat(format: TextureFormat): GlTextureFormat {
    if (format === 'bgra8unorm')
        throw new Error('bgra8unorm is a WebGPU swap-chain format and cannot be allocated on WebGL2');
    return TEXTURE_FORMAT[format];
}

// ------------------------------------------------------------------------------------------------
// Vertex attributes
// ------------------------------------------------------------------------------------------------

/** What `vertexAttribPointer` needs for one attribute. */
export interface GlVertexFormat {
    /** Components per attribute, 1..4. */
    readonly size: number;
    readonly type: number;
    /** Whether integer data is scaled into 0..1 (or -1..1) when read by the shader. */
    readonly normalized: boolean;
    /** True when the attribute must be bound with `vertexAttribIPointer` instead. */
    readonly integer: boolean;
}

const VERTEX_FORMAT: Readonly<Record<VertexFormat, GlVertexFormat>> = {
    'float32':   { size: 1, type: GL.FLOAT,          normalized: false, integer: false },
    'float32x2': { size: 2, type: GL.FLOAT,          normalized: false, integer: false },
    'float32x3': { size: 3, type: GL.FLOAT,          normalized: false, integer: false },
    'float32x4': { size: 4, type: GL.FLOAT,          normalized: false, integer: false },
    'uint8x4':   { size: 4, type: GL.UNSIGNED_BYTE,  normalized: false, integer: true  },
    'unorm8x4':  { size: 4, type: GL.UNSIGNED_BYTE,  normalized: true,  integer: false },
    'snorm8x4':  { size: 4, type: GL.BYTE,           normalized: true,  integer: false },
    'unorm16x4': { size: 4, type: GL.UNSIGNED_SHORT, normalized: true,  integer: false },
    'uint16x2':  { size: 2, type: GL.UNSIGNED_SHORT, normalized: false, integer: true  },
    'uint16x4':  { size: 4, type: GL.UNSIGNED_SHORT, normalized: false, integer: true  },
    'sint32':    { size: 1, type: GL.INT,            normalized: false, integer: true  },
    'sint32x2':  { size: 2, type: GL.INT,            normalized: false, integer: true  },
    'sint32x3':  { size: 3, type: GL.INT,            normalized: false, integer: true  },
    'sint32x4':  { size: 4, type: GL.INT,            normalized: false, integer: true  },
    'uint32':    { size: 1, type: GL.UNSIGNED_INT,   normalized: false, integer: true  },
    'uint32x2':  { size: 2, type: GL.UNSIGNED_INT,   normalized: false, integer: true  },
    'uint32x3':  { size: 3, type: GL.UNSIGNED_INT,   normalized: false, integer: true  },
    'uint32x4':  { size: 4, type: GL.UNSIGNED_INT,   normalized: false, integer: true  },
};

export function glVertexFormat(format: VertexFormat): GlVertexFormat { return VERTEX_FORMAT[format]; }

// ------------------------------------------------------------------------------------------------
// Buffers
// ------------------------------------------------------------------------------------------------

/**
 * The GL target a buffer of this usage binds to. WebGL2 has no usage mask, so a multi-role usage picks
 * one: index beats vertex beats uniform, and a copy-only buffer lands on the neutral COPY_READ_BUFFER.
 */
export function glBufferTarget(usage: BufferUsageFlags): number {
    if (usage & BufferUsage.INDEX) return GL.ELEMENT_ARRAY_BUFFER;
    if (usage & BufferUsage.VERTEX) return GL.ARRAY_BUFFER;
    if (usage & BufferUsage.UNIFORM) return GL.UNIFORM_BUFFER;
    return GL.COPY_READ_BUFFER;
}

/**
 * The draw hint for a buffer of this usage, derived rather than passed in so descriptors stay
 * WebGPU-shaped. `COPY_DST` is the signal that the engine intends to rewrite the buffer.
 */
export function glBufferUsageHint(usage: BufferUsageFlags): number {
    return (usage & BufferUsage.COPY_DST) ? GL.DYNAMIC_DRAW : GL.STATIC_DRAW;
}
