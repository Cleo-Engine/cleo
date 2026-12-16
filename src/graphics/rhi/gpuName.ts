// Reading what a browser says about the GPU. Every name here is best-effort text for a person to read: browsers
// withhold or reword these strings, so nothing may branch on them.

/** What a WebGL renderer string names. */
export interface RendererName {
    /** The GPU, without the driver's decoration: `NVIDIA GeForce RTX 3060`. '' when the string names none. */
    readonly name: string;
    /** The native API the browser translates to, or null when the string does not say. */
    readonly nativeApi: string | null;
    /** Drawn by the processor, with no GPU behind it. */
    readonly software: boolean;
}

// In order: `OpenGL ES` before `OpenGL`.
const NATIVE_APIS: readonly (readonly [RegExp, string])[] = [
    [/\b(?:d3d|direct3d\s?)12/i, 'Direct3D 12'],
    [/\b(?:d3d|direct3d\s?)11/i, 'Direct3D 11'],
    [/\b(?:d3d|direct3d\s?)9/i, 'Direct3D 9'],
    [/\bmetal\b/i, 'Metal'],
    [/\bvulkan\b/i, 'Vulkan'],
    [/\bopengl\s?es/i, 'OpenGL ES'],
    [/\bopengl\b/i, 'OpenGL'],
];

/** The native graphics API `text` names (`D3D12`, `ANGLE (… Direct3D11 …)`, `vulkan`), spelled out; null for none. */
export function nativeApiName(text: string): string | null {
    return NATIVE_APIS.find(([pattern]) => pattern.test(text))?.[1] ?? null;
}

const SOFTWARE = /swiftshader|llvmpipe|softpipe|basic render|\bwarp\b/i;

/** `text` split at the commas outside any brackets: a device name may hold its own. */
function splitTopLevel(text: string): string[] {
    const parts: string[] = [];
    let depth = 0, from = 0;
    for (let i = 0; i < text.length; i++) {
        if (text[i] === '(') depth++;
        else if (text[i] === ')') depth--;
        else if (text[i] === ',' && depth === 0) { parts.push(text.slice(from, i)); from = i + 1; }
    }
    parts.push(text.slice(from));
    return parts.map(p => p.trim());
}

/**
 * A WebGL `UNMASKED_RENDERER` string, read. Most browsers report `ANGLE (vendor, device, driver)`, the device carrying
 * its PCI id and shader models; the rest report the driver's own name.
 */
export function parseRendererName(renderer: string): RendererName {
    const angle = renderer.match(/^ANGLE \((.*)\)/);
    const parts = angle ? splitTopLevel(angle[1]) : [renderer];
    const device = parts.length > 1 ? parts[1] : parts[0];
    const name = device
        .replace(/^ANGLE Metal Renderer:\s*/i, '')
        .replace(/^Vulkan [\d.]+ \((.*)\)$/i, '$1')
        .replace(/\s*\(0x[0-9a-f]+\)/gi, '')
        .replace(/\s+Direct3D\s?\d.*$/i, '')
        .replace(/\/PCI.*$/i, '')
        .replace(/^Mesa (?:DRI )?/i, '')
        .replace(/\((?:R|TM)\)/gi, '')
        .replace(/\s+/g, ' ')
        .trim();
    return { name, nativeApi: nativeApiName(renderer), software: SOFTWARE.test(renderer) };
}

const VENDORS: readonly (readonly [RegExp, string])[] = [
    [/nvidia/i, 'NVIDIA'], [/\bamd\b|\bati\b|radeon/i, 'AMD'], [/intel/i, 'Intel'], [/apple/i, 'Apple'],
    [/qualcomm|adreno/i, 'Qualcomm'], [/\barm\b|mali/i, 'Arm'], [/imagination|powervr/i, 'Imagination'],
    [/samsung/i, 'Samsung'], [/microsoft/i, 'Microsoft'], [/google|swiftshader/i, 'Google'],
];

/** The GPU maker `text` names, as it spells itself; `text` itself when it is none of the known ones, null when empty. */
export function vendorName(text: string): string | null {
    // `Google Inc. (NVIDIA)`: the browser's own vendor, with the GPU's in brackets.
    const inner = text.match(/\(([^()]+)\)\s*$/)?.[1] ?? text;
    return VENDORS.find(([pattern]) => pattern.test(inner))?.[1] ?? (inner.trim() || null);
}
