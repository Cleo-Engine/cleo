import { Logger } from '../core/logger';
import type { Device } from './rhi/device';
import { device, releaseDevice, setDevice } from './rhi/deviceHandle';

/** One renderer's device acquisition, publication and final release. */
export class RenderDeviceOwner {
    private readonly lifetime = new AbortController();
    private initializing: Promise<void> | null = null;
    private owned?: Device;
    private prepared = false;

    constructor(private readonly releaseResources: () => void) {}

    public get signal(): AbortSignal { return this.lifetime.signal; }
    public get ready(): boolean { return this.prepared; }
    public get current(): Device | undefined { return this.owned; }

    public initialize(acquire: () => Promise<Device>, prepare: (gpu: Device) => void): Promise<void> {
        if (this.signal.aborted) return Promise.reject(new Error('Renderer disposed'));
        if (this.prepared) return Promise.resolve();
        // Publish the promise before any host callback can re-enter initialization.
        this.initializing ??= Promise.resolve().then(async () => {
            if (this.signal.aborted) throw new Error('Renderer disposed');
            const gpu = await acquire();
            if (this.signal.aborted) {
                gpu.destroy();
                throw new Error('Renderer disposed');
            }
            this.owned = gpu;
            setDevice(gpu);
            try {
                prepare(gpu);
                if (this.signal.aborted) throw new Error('Renderer disposed');
                this.prepared = true;
            } catch (error) {
                this.release();
                throw error;
            }
        }).finally(() => { this.initializing = null; });
        return this.initializing;
    }

    public dispose(): void {
        if (this.signal.aborted) return;
        this.lifetime.abort();
        this.release();
    }

    private release(): void {
        this.prepared = false;
        const gpu = this.owned;
        this.owned = undefined;
        if (!gpu) return;
        // A replacement engine may already own the shared caches and profiler.
        if (device === gpu) {
            try { this.releaseResources(); } catch (error) { Logger.error(error); }
        }
        releaseDevice(gpu);
    }
}
