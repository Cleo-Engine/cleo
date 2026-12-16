import type { BackendKind } from 'cleo';

/**
 * The graphics API Studio and the Creator ask for when they construct the engine: WebGPU, unless this machine was set
 * to WebGL 2. A property of the machine, so it must stay out of the project and out of the dock layout. A request:
 * where there is no WebGPU the engine runs on WebGL 2 and says why (`Renderer.backendFallbackReason`).
 *
 * Read exactly once, before `new CleoEngine(...)`: a live context cannot change API underneath the
 * buffers, textures and programs built on it, so a switch takes effect on the next reload.
 */

const KEY = 'cleo_renderer_backend';

export function readBackendPreference(): BackendKind {
    try {
        return localStorage.getItem(KEY) === 'webgl2' ? 'webgl2' : 'webgpu';
    } catch {
        return 'webgpu'; // private mode, or storage disabled
    }
}

export function writeBackendPreference(backend: BackendKind): void {
    try {
        // Store only the non-default, so clearing the setting also clears the key.
        if (backend === 'webgpu') localStorage.removeItem(KEY);
        else localStorage.setItem(KEY, backend);
    } catch {
        /* nothing to do — the preference simply will not persist */
    }
}
