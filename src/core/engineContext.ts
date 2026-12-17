import type { Device } from '../graphics/rhi/device';
import type { InputSystem } from '../input/inputSystem';
import { ResourceScope } from './resourceScope';
import { ScenePreloads } from './scenePreload';

/** Internal owners behind the engine facade. A retained scene can have many attachments. */
export class EngineContext {
    public readonly lifetime = new ResourceScope();
    public attachment = new ResourceScope();
    public readonly preloads = new ScenePreloads();
    public device?: Device;

    constructor(public readonly input: InputSystem) {
        this.lifetime.own(() => this.preloads.release());
        this.lifetime.own(() => this.attachment.close());
    }

    public detach(releaseProject: boolean): void {
        const old = this.attachment;
        this.attachment = new ResourceScope();
        old.close();
        if (releaseProject) this.preloads.release();
        else this.preloads.cancelPending();
    }
}
