import type { BackendKind, DeviceCapabilities } from './device';
import { vendorName } from './gpuName';
import { probeAdapter } from './webgl2/capabilities';

// The graphics hardware a device runs on, for a person to read (Studio's Options ▸ Engine ▸ Runtime). Best-effort by
// nature: a browser withholds most of it, so every field says when it is unknown and nothing may branch on one.

export interface HardwareInfo {
    /** The GPU's name, or its maker and family when the browser gives no more. */
    readonly gpu: string;
    readonly vendor: string | null;
    /** The GPU family (`ampere`, `rdna-2`), where the API names it. */
    readonly architecture: string | null;
    readonly type: 'discrete' | 'integrated' | 'software' | null;
    readonly driver: string | null;
    /** The API the browser drives the GPU with under WebGPU or WebGL 2: Direct3D 12, Vulkan, Metal… */
    readonly nativeApi: string;
    /** Whether the browser named {@link nativeApi}; false when it is the one this system normally uses. */
    readonly nativeApiReported: boolean;
}

type Adapter = NonNullable<DeviceCapabilities['adapterInfo']>;
type System = 'windows' | 'apple' | 'other';

/** What browsers drive each API with, where they do not say. */
const USUAL_NATIVE_API: Readonly<Record<BackendKind, Readonly<Record<System, string>>>> = {
    webgpu: { windows: 'Direct3D 12', apple: 'Metal', other: 'Vulkan' },
    webgl2: { windows: 'Direct3D 11', apple: 'Metal', other: 'OpenGL' },
};

/** The system a browser's platform string names. */
export function systemOf(platform: string): System {
    if (/^win/i.test(platform)) return 'windows';
    return /^mac|^ip(?:hone|ad|od)|^ios/i.test(platform) ? 'apple' : 'other';
}

function typeOf(info: Adapter | undefined): HardwareInfo['type'] {
    if (info?.software) return 'software';
    const type = info?.type ?? '';
    return /discrete/i.test(type) ? 'discrete' : /integrated/i.test(type) ? 'integrated' : /cpu/i.test(type) ? 'software' : null;
}

/**
 * What `caps` says about the hardware, filled in from the host. `probe` names the GPU through a second API, and is
 * asked only when the device could not: its answer counts only when it is the same maker's, since a machine with two
 * GPUs may give each API a different one.
 */
export function describeHardware(caps: Pick<DeviceCapabilities, 'backend' | 'adapterInfo'>,
                                 host: { platform: string; probe?: () => Adapter | undefined }): HardwareInfo {
    const info = caps.adapterInfo;
    const vendor = vendorName(info?.vendor ?? '');
    let name = info?.name ?? '';
    if (!name && host.probe) {
        const other = host.probe();
        if (other?.name && (!vendor || vendorName(other.vendor) === vendor)) name = other.name;
    }
    const architecture = info?.architecture || null;
    const driver = info?.driver?.replace(/^.*\bdriver version\s+/i, '').trim() || null;
    return {
        gpu: name || [vendor, architecture].filter(Boolean).join(' ') || 'Not reported',
        vendor, architecture, driver,
        type: typeOf(info),
        nativeApi: info?.nativeApi ?? USUAL_NATIVE_API[caps.backend][systemOf(host.platform)],
        nativeApiReported: !!info?.nativeApi,
    };
}

const known = new WeakMap<DeviceCapabilities, HardwareInfo>();

/** {@link describeHardware} for this browser, worked out once per device. */
export function readHardwareInfo(caps: DeviceCapabilities): HardwareInfo {
    let info = known.get(caps);
    if (!info) {
        const nav = typeof navigator === 'undefined' ? undefined
            : navigator as Navigator & { userAgentData?: { platform?: string } };
        info = describeHardware(caps, { platform: nav?.userAgentData?.platform || nav?.platform || '', probe: probeAdapter });
        known.set(caps, info);
    }
    return info;
}
