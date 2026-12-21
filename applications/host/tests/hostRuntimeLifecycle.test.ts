import { expect, it, vi } from 'vitest';
import { CleoEngine } from 'cleo';
import { packDataBin, packDataBinV3, storeChunks } from '../../studio/src/features/publish/pack';
import { HostRuntime } from '../src/hostRuntime';

it('releases each scene once and cancels a scene change on host disposal', async () => {
    const entry = (name: string) => ({ name, scene: { type: 'node', name: 'root', id: name, children: [] } });
    const { buffer } = packDataBin({
        version: 2, entry: 'a', scenes: { a: entry('A'), b: entry('B') }, textureBytes: [],
    });
    const host = await HostRuntime.open({ bin: buffer }, { physicsBackend: 'cannon' });
    try {
        const first = vi.spyOn(host.scene, 'dispose');
        await host.loadScene('b');
        expect(first).toHaveBeenCalledOnce();
        expect(host.sceneName).toBe('B');
        const second = vi.spyOn(host.scene, 'dispose');
        const disposePhysics = vi.spyOn(host.engine.physics, 'dispose');
        const loading = host.loadScene('a');
        host.dispose();
        host.dispose();
        await loading;
        expect(second).toHaveBeenCalledOnce();
        expect(disposePhysics).toHaveBeenCalledOnce();
        expect(() => host.scene).toThrow(/no active scene/);
        expect(CleoEngine.instance).toBeNull();
    } finally {
        host.dispose();
    }
});

it('runs a packed data.bin from its pack files, and says which one is missing', async () => {
    const entry = (name: string) => ({ name, scene: { type: 'node', name: 'root', id: name, children: [] } });
    const data = () => ({ version: 2, entry: 'a', scenes: { a: entry('A'), b: entry('B') }, textureBytes: [] });
    const packed = await packDataBinV3(data(), storeChunks);
    expect(packed.packs.length).toBeGreaterThan(0);
    const host = await HostRuntime.open({ bin: packed.buffer, packs: new Map(packed.packs.map(p => [p.file, p.bytes])) }, { physicsBackend: 'cannon' });
    try {
        expect(host.sceneName).toBe('A');
        await host.loadScene('b');
        expect(host.sceneName).toBe('B');
        expect(host.contentHash).toMatch(/^[0-9a-f]{16}$/);
    } finally {
        host.dispose();
    }
    const again = await packDataBinV3(data(), storeChunks);
    await expect(HostRuntime.open({ bin: again.buffer, packs: new Map() }, { physicsBackend: 'cannon' })).rejects.toThrow(/packs\//);
});
