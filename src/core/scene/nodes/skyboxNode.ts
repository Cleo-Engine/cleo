import { Skybox } from "../../../graphics/skybox";
import { vec3 } from "gl-matrix";
import { v4 as uuidv4 } from 'uuid';
import { Node } from "./node";
import { TextureManager } from "../../../graphics/systems/textureManager";
import { ContentReveal } from "./contentSource";
import {
    BoundAssetCancelled, isAssetAddress, throwIfCancelled,
    type BoundAssetAccess, type BoundAssetRequest, type BoundAssetState, type BoundAssetTarget,
} from "../boundAsset";

/** What a Data Binding under a Skybox may ask of the panorama it names (BoundAssetRequest's `options`). */
export interface BoundSkyOptions {
    /** The largest side the panorama is read at, from an address (4096 by default). */
    maxSize?: number;
}

/**
 * Cubemap sky. Scene singleton.
 *
 * Its sky is six faces (what a Poly Haven HDRI dropped on the viewport makes, saved with the scene), or a 2:1
 * equirectangular panorama: one of the project's textures, named by `panoramaId` and wrapped onto a cube by the
 * renderer (render/panoramaCubes.ts), so the scene saves an id and the texture ships like any other. A Data Binding
 * under it shows another panorama while the application runs (a record naming a texture by id, or an image or KTX2
 * file at an address); its own sky shows again when the binding goes.
 */
export class SkyboxNode extends Node implements BoundAssetTarget {
    private readonly _skybox: Skybox
    private _initialized: boolean;
    /** The panorama texture it shows as its own sky (saved), or null for its faces. */
    private _panoramaId: string | null = null;

    constructor(name: string, skybox: Skybox, id: string = uuidv4()) {
        super(name, 'skybox', id);
        this._skybox = skybox;
        this._initialized = false;
    }

    public initializeSkybox(): void {
        this._skybox.mesh.create(this._skybox.box.getData(['position']), this._skybox.box.indices.length, this._skybox.box.indices);
        this._initialized = true;
    }

    public static parse(parent: Node, json: any) {
        const panoramaId = typeof json.skybox?.panoramaId === 'string' && json.skybox.panoramaId ? json.skybox.panoramaId : null;
        const faces = json.skybox?.faces;
        if (panoramaId && !faces) {
            const node = new SkyboxNode(json.name, new Skybox(null), json.id);
            node._panoramaId = panoramaId;
            Node.finishParse(node, parent, json);
            return;
        }
        Skybox.fromBase64({
            posX: faces.positiveX,
            negX: faces.negativeX,
            posY: faces.positiveY,
            negY: faces.negativeY,
            posZ: faces.positiveZ,
            negZ: faces.negativeZ
        }).then(skybox => {
            const node = new SkyboxNode(json.name, skybox, json.id);
            node._panoramaId = panoramaId;
            Node.finishParse(node, parent, json);
        });
    }

    protected _serializePayload(): any {
        // A panorama sky saves its texture's id alone: its faces are made by the renderer, never stored.
        if (this._panoramaId) return { skybox: { panoramaId: this._panoramaId } };
        return { skybox: this._skybox.serialize() };
    }

    public get skybox(): Skybox { return this._skybox; }
    public get initialized(): boolean { return this._initialized; }

    /** The panorama texture (a 2:1 image of the project) it shows as its own sky, or null for its six faces. */
    public get panoramaId(): string | null { return this._panoramaId; }
    public set panoramaId(id: string | null) { this._panoramaId = typeof id === 'string' && id ? id : null; }

    /** The panorama it shows now: what a Data Binding brought, else its own; null when it shows its six faces. */
    public get shownPanoramaId(): string | null { return this._bound?.id ?? this._panoramaId; }

    /** Whether its six faces hold a sky (a panorama sky has none). */
    public get hasFaces(): boolean { return this._skybox.texture.width > 0; }

    // ---- What a Data Binding shows in it ------------------------------------------------------------------------

    /** @experimental A Data Binding in asset mode shows a panorama in it. */
    public readonly boundAssetKind = 'skybox' as const;
    /** Runtime only, never saved: the panorama a binding brought, and whether this node read it from an address. */
    private _bound: { id: string; owned: boolean } | null = null;
    private _boundState: BoundAssetState | null = null;
    private _boundRequest = 0;
    /** When the panorama a Data Binding asked for first showed, and its events (ContentLoaded, ContentFailed). */
    public readonly contentReveal = new ContentReveal();

    /** @experimental Where its bound panorama is (null: none asked for). */
    public get boundAssetState(): BoundAssetState | null { return this._boundState; }

    /**
     * @experimental Show the panorama a Data Binding asks for: a texture of the project by id, or an image or KTX2 file
     * at an address. The sky showing stays until the new one is read; the renderer then wraps it onto a cube.
     */
    public async applyBoundAsset(request: BoundAssetRequest<unknown>, signal: AbortSignal, access: BoundAssetAccess = { auth: 'none' }): Promise<void> {
        const asset = typeof request?.asset === 'string' ? request.asset.trim() : '';
        throwIfCancelled(signal, asset);
        if (!asset) throw new Error('A request names no asset');
        const requestNo = ++this._boundRequest;
        const current = () => requestNo === this._boundRequest && !signal.aborted;
        const set = (state: BoundAssetState) => { if (current()) this._boundState = state; };
        const reveal = this.contentReveal;
        reveal.follow('');
        reveal.follow(asset);
        set({ phase: 'loading', asset, progress: 0, message: null });
        reveal.progress(this, 0);
        const textures = TextureManager.Instance;
        let loaded: { id: string; owned: boolean } | null = null;
        try {
            if (isAssetAddress(asset)) {
                const { startBoundTexture } = await import('../../../remote/boundTextureContent');
                const maxSize = (request.options as BoundSkyOptions | undefined)?.maxSize ?? 4096;
                const made = await startBoundTexture(asset, {
                    auth: access.auth, signal, maxSize, config: { wrapping: 'clamp', mipMap: false },
                    onProgress: share => { set({ phase: 'loading', asset, progress: share, message: null }); if (current()) reveal.progress(this, share); },
                });
                loaded = { id: made.id, owned: true };
                throwIfCancelled(signal, asset);
                if (!await made.loaded) throw new Error(`${asset} is not an image or KTX2 file that can be read`);
            } else {
                if (!textures.getTexture(asset)) throw new Error(`There is no texture '${asset}' in the project`);
                loaded = { id: asset, owned: false };
            }
            if (!current()) throw new BoundAssetCancelled(asset);
        } catch (error) {
            if (loaded?.owned) this._release(loaded);
            if (error instanceof BoundAssetCancelled || !current()) throw new BoundAssetCancelled(asset);
            const message = String((error as Error)?.message ?? error);
            this._boundState = { phase: 'failed', asset, progress: 0, message };
            reveal.fail(this, message);
            throw error;
        }
        this._show(loaded);
        this._boundState = { phase: 'ready', asset, progress: 1, message: null };
        reveal.reveal(this);
    }

    /** @experimental The binding left: its own sky shows again. */
    public clearBoundAsset(): void {
        this._boundRequest++;
        this._boundState = null;
        this._show(null);
    }

    private _show(next: { id: string; owned: boolean } | null): void {
        const was = this._bound;
        if (was?.id === next?.id) return;
        this._bound = next;
        if (was) this._release(was);
    }

    /** Let go of a panorama this node read from an address (one of the project's stays). */
    private _release(shown: { id: string; owned: boolean }): void {
        if (!shown.owned) return;
        const texture = TextureManager.Instance.getTexture(shown.id);
        TextureManager.Instance.removeTexture(shown.id);
        texture?.delete();
    }

    /** Selection bounds: large enough to enclose the sky. */
    public getBoundingBox(): { min: vec3, max: vec3 } {
        const position = this.worldPosition;
        const radius = 1000;

        const min = vec3.fromValues(
            position[0] - radius,
            position[1] - radius,
            position[2] - radius
        );
        const max = vec3.fromValues(
            position[0] + radius,
            position[1] + radius,
            position[2] + radius
        );

        return { min, max };
    }
}
