// Which GPU format a Basis-encoded KTX2 texture is transcoded to on this device. Decided once per texture, before
// any level is transcoded, from how it was encoded and what the device enabled (DeviceCapabilities.compressedFormats).
//
// No hardware family covers every device: Windows GPUs sample BC only, phones ASTC and ETC2 only, Apple Silicon
// all three. So the order below tries each in turn and ends at RGBA8, which always works and costs 4 bytes a texel.
// Every target is UNORM: the shaders decode colour themselves (pow 2.2), and an sRGB format would decode twice.
//
// The orders, and why:
// - UASTC transcodes to ASTC 4x4 losslessly (same block) and to BC7 within ~1 dB, so those two lead. Elsewhere
//   ETC2, then BC3/BC1, which lose more.
// - ETC1S transcodes to ETC1 (so ETC2 RGB) at no cost, and to BC1/BC3 cheaply. Its BC7 output measured far worse
//   on the mips below level 0 than BC1/BC3 (tests/rhiCompressedFormats.test.ts names the fixture), so BC1/BC3 come
//   before BC7 for it, as PlayCanvas does.
// - On Linux, ETC2 and ASTC are usually Mesa emulating them in software, so BC is preferred whatever the encoding.
// - UASTC HDR goes to BC6H or nowhere: the engine has no half-float upload path for it yet.
//
// Pure: no DOM, no engine imports beyond types.

import type { TextureFormat } from '../rhi/types';
import type { Ktx2Mode } from './ktx2Index';

/** The transcoder's own name for a target (`transcoder_texture_format.cTF<name>`). */
export type BasisTarget =
    | 'ASTC_4x4_RGBA' | 'BC7_RGBA' | 'BC3_RGBA' | 'BC1_RGB' | 'BC4_R' | 'BC5_RG' | 'BC6H'
    | 'ETC2_RGBA' | 'ETC1_RGB' | 'ETC2_EAC_R11' | 'ETC2_EAC_RG11' | 'RGBA32';

/** What a texture is transcoded to: the format allocated, and the transcoder's name for the same thing. */
export interface TranscodeChoice {
    readonly format: TextureFormat;
    readonly basis: BasisTarget;
}

/** What is known of the texture when the choice is made. */
export interface TranscodeSource {
    readonly mode: Ktx2Mode;
    readonly hasAlpha: boolean;
}

export interface TranscodeOptions {
    /** Try BC before ETC2 and ASTC: true on Linux desktops (see {@link prefersBC}). */
    readonly preferBC?: boolean;
}

const ASTC: TranscodeChoice = { format: 'astc-4x4-unorm', basis: 'ASTC_4x4_RGBA' };
const BC7: TranscodeChoice = { format: 'bc7-rgba-unorm', basis: 'BC7_RGBA' };
const BC3: TranscodeChoice = { format: 'bc3-rgba-unorm', basis: 'BC3_RGBA' };
const BC1: TranscodeChoice = { format: 'bc1-rgba-unorm', basis: 'BC1_RGB' };
const BC6H: TranscodeChoice = { format: 'bc6h-rgb-ufloat', basis: 'BC6H' };
const ETC2_RGBA: TranscodeChoice = { format: 'etc2-rgba8unorm', basis: 'ETC2_RGBA' };
// ETC1 is a subset of ETC2 RGB: an ETC2 device samples it as etc2-rgb8unorm.
const ETC2_RGB: TranscodeChoice = { format: 'etc2-rgb8unorm', basis: 'ETC1_RGB' };
/** The fallback every device has. */
export const RGBA8_CHOICE: TranscodeChoice = { format: 'rgba8unorm', basis: 'RGBA32' };

/**
 * The format to transcode `source` to on a device that can sample `formats`, or null when there is none (a UASTC
 * HDR texture on a device without BC6H). Never null for LDR: RGBA8 ends every list.
 */
export function chooseTranscodeTarget(source: TranscodeSource, formats: ReadonlySet<TextureFormat> | undefined,
                                      options: TranscodeOptions = {}): TranscodeChoice | null {
    const has = (choice: TranscodeChoice) => formats?.has(choice.format) ?? false;
    const alpha = source.hasAlpha;
    const bcLow = alpha ? BC3 : BC1;
    const etc2 = alpha ? ETC2_RGBA : ETC2_RGB;

    let order: TranscodeChoice[];
    switch (source.mode) {
        case 'uastc-hdr':
            return has(BC6H) ? BC6H : null;
        case 'uastc':
            order = options.preferBC ? [BC7, ASTC, etc2, bcLow] : [ASTC, BC7, etc2, bcLow];
            break;
        case 'etc1s':
            order = options.preferBC ? [bcLow, BC7, etc2, ASTC] : [etc2, bcLow, BC7, ASTC];
            break;
    }
    return order.find(has) ?? RGBA8_CHOICE;
}

/**
 * Whether this platform's ETC2 and ASTC are likely software emulation, so BC should win: a Linux desktop browser
 * (Mesa reports ETC2/ASTC it decodes on the CPU). Android reports Linux too and is excluded.
 */
export function prefersBC(userAgent: string = typeof navigator !== 'undefined' ? navigator.userAgent : ''): boolean {
    return /Linux|X11|CrOS/.test(userAgent) && !/Android/.test(userAgent);
}
