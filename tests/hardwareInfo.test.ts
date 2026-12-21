import { describe, it, expect, vi } from 'vitest';
import { nativeApiName, parseRendererName, vendorName } from '../src/graphics/rhi/gpuName';
import { describeHardware, systemOf } from '../src/graphics/rhi/hardwareInfo';

/** What a person reads about their GPU, from the strings browsers really report. */

describe('a WebGL renderer string, read', () => {
    it.each([
        ['ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 (0x00002487) Direct3D11 vs_5_0 ps_5_0, D3D11)',
            'NVIDIA GeForce RTX 3060', 'Direct3D 11', false],
        ['ANGLE (Intel(R) HD Graphics 520 Direct3D11 vs_5_0 ps_5_0)', 'Intel HD Graphics 520', 'Direct3D 11', false],
        ['ANGLE (NVIDIA, NVIDIA GeForce GTX 980 Direct3D11 vs_5_0 ps_5_0), or similar',
            'NVIDIA GeForce GTX 980', 'Direct3D 11', false],
        ['ANGLE (Apple, ANGLE Metal Renderer: Apple M1 Pro, Unspecified Version)', 'Apple M1 Pro', 'Metal', false],
        ['ANGLE (Intel, Mesa Intel(R) UHD Graphics 620 (KBL GT2), OpenGL 4.6 (Core Profile) Mesa 21.2.6)',
            'Intel UHD Graphics 620 (KBL GT2)', 'OpenGL', false],
        ['ANGLE (AMD, Vulkan 1.3.224 (AMD Radeon RX 6800 (RADV NAVI21) (0x000073BF)), radv)',
            'AMD Radeon RX 6800 (RADV NAVI21)', 'Vulkan', false],
        ['ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)',
            'SwiftShader Device (Subzero)', 'Vulkan', true],
        ['NVIDIA GeForce GTX 1080/PCIe/SSE2', 'NVIDIA GeForce GTX 1080', null, false],
        ['Apple GPU', 'Apple GPU', null, false],
        ['', '', null, false],
    ])('%s', (raw, name, nativeApi, software) => {
        expect(parseRendererName(raw)).toEqual({ name, nativeApi, software });
    });

    it('spells out the API names Chromium gives a WebGPU adapter', () => {
        expect(['D3D12', 'D3D11', 'vulkan', 'metal', 'openGLES', 'openGL', 'null', ''].map(nativeApiName))
            .toEqual(['Direct3D 12', 'Direct3D 11', 'Vulkan', 'Metal', 'OpenGL ES', 'OpenGL', null, null]);
    });

    it('finds the GPU maker behind the browser vendor', () => {
        expect(['Google Inc. (NVIDIA)', 'nvidia', 'ATI Technologies Inc.', 'Intel', 'Acme', ''].map(vendorName))
            .toEqual(['NVIDIA', 'NVIDIA', 'AMD', 'Intel', 'Acme', null]);
    });
});

describe('the hardware a device runs on', () => {
    const webgpu = (adapterInfo: object) => ({ backend: 'webgpu' as const,
        adapterInfo: { vendor: 'nvidia', architecture: 'ampere', device: '', description: '', ...adapterInfo } });
    const gl = (vendor: string, name: string) => () => ({ vendor, architecture: '', device: '', description: '', name });

    it('takes everything from an adapter that says it all, and asks nobody else', () => {
        const probe = vi.fn();
        expect(describeHardware(webgpu({ name: 'NVIDIA GeForce RTX 3060', nativeApi: 'Direct3D 12', type: 'discrete GPU',
            driver: 'D3D12 driver version 32.0.16.1088' }), { platform: 'Windows', probe })).toEqual({
            gpu: 'NVIDIA GeForce RTX 3060', vendor: 'NVIDIA', architecture: 'ampere', type: 'discrete',
            driver: '32.0.16.1088', nativeApi: 'Direct3D 12', nativeApiReported: true,
        });
        expect(probe).not.toHaveBeenCalled();
    });

    it('names the GPU through WebGL where the adapter does not, and says the native API is a guess', () => {
        const hw = describeHardware(webgpu({}), { platform: 'Windows',
            probe: gl('Google Inc. (NVIDIA)', 'NVIDIA GeForce RTX 3060') });
        expect(hw).toMatchObject({ gpu: 'NVIDIA GeForce RTX 3060', type: null, driver: null,
            nativeApi: 'Direct3D 12', nativeApiReported: false });
    });

    it("does not pass off another maker's GPU as the one in use", () => {
        const hw = describeHardware(webgpu({}), { platform: 'Windows', probe: gl('Google Inc. (Intel)', 'Intel UHD Graphics') });
        expect(hw.gpu).toBe('NVIDIA ampere');
    });

    it('says so when nothing is reported at all', () => {
        expect(describeHardware({ backend: 'webgl2' }, { platform: 'Linux x86_64' }))
            .toMatchObject({ gpu: 'Not reported', vendor: null, nativeApi: 'OpenGL', nativeApiReported: false });
    });

    it('expects the API each system uses', () => {
        expect(['Windows', 'Win32', 'macOS', 'MacIntel', 'iPhone', 'Linux x86_64', 'Android', ''].map(systemOf))
            .toEqual(['windows', 'windows', 'apple', 'apple', 'apple', 'other', 'other', 'other']);
        expect(describeHardware(webgpu({}), { platform: 'macOS' }).nativeApi).toBe('Metal');
        expect(describeHardware(webgpu({}), { platform: 'Android' }).nativeApi).toBe('Vulkan');
    });

    it('calls a processor drawing on its own software', () => {
        expect(describeHardware(webgpu({ software: true, type: 'CPU' }), { platform: 'Windows' }).type).toBe('software');
        expect(describeHardware(webgpu({ type: 'integrated GPU' }), { platform: 'Windows' }).type).toBe('integrated');
    });
});
