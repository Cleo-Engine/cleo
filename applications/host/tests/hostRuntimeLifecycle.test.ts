import { expect, it, vi } from 'vitest';
import { CleoEngine } from 'cleo';
import { packGameBin } from '../../studio/src/features/publish/pack';
import { HostRuntime } from '../src/hostRuntime';

it('releases each scene once and cancels a scene change on host disposal', async () => {
    const entry = (name: string) => ({ name, scene: { type: 'node', name: 'root', id: name, children: [] } });
    const { buffer } = packGameBin({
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
