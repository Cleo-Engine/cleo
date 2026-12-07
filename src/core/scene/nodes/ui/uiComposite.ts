import { mat4 } from "gl-matrix";
import { SpriteNode } from "../spriteNode";
import { Sprite } from "../../../../graphics/sprite";
import { Texture } from "../../../../graphics/texture";
import { TextureManager } from "../../../../graphics/systems/textureManager";
import { markEditorOwned } from "../../editorNodes";
import type { Camera } from "../../../camera";
import type { Node } from "../node";

/**
 * A world UI panel drawn INTO the frame, where the world can hide it, rather than over it (UIRootNode.depthComposite).
 * The page draws the panel's own elements into a picture (HTML-in-Canvas: the UI layer's uiComposite.ts), which becomes
 * this sprite's texture; the sprite lies over exactly the rectangle the panel shows on screen, depth-tested like any
 * sprite, so a wall in front of a nameplate hides it. The panel's elements stay on the page, unseen, for the pointer
 * and the focus. Where the page cannot draw its elements, nothing here is made and the panel draws over the frame.
 */
export class UICompositeSprite extends SpriteNode {
    /** The matrix the quad draws with this frame, set by its root's solve: the unit quad laid over the panel. */
    public readonly quad = mat4.create();

    constructor(textureId: string) {
        // Shown at the brightness it was drawn, whatever the exposure: a panel's colours are its own.
        super('__editor__uiComposite', Sprite.fromTexture(textureId, { transparent: true, side: 'double', exposureWeight: 0 }), 'free');
        markEditorOwned(this);
    }

    public quadMatrixInto(out: mat4, _camera: Camera): mat4 {
        return mat4.copy(out, this.quad);
    }
}

/** One panel's picture and the sprite showing it. */
export interface UIComposite {
    texture: Texture;
    textureId: string;
    sprite: UICompositeSprite;
}

/** Every composite alive, by the root it draws: swept when its root leaves the scene, and when a play session ends. */
const live = new Map<UIComposite, Node>();

let serial = 0;

/** Make `root`'s composite: its texture, and its sprite under it. */
export function createComposite(root: Node): UIComposite {
    const texture = new Texture({ mipMap: false, wrapping: 'clamp' });
    const textureId = TextureManager.Instance.addTexture(texture, `__uiComposite:${root.id}:${++serial}`);
    const sprite = new UICompositeSprite(textureId);
    sprite.visible = false;
    root.addChild(sprite);
    const composite = { texture, textureId, sprite };
    live.set(composite, root);
    return composite;
}

/** Take a composite away: its sprite from the scene, its texture from the GPU. */
export function disposeComposite(composite: UIComposite): void {
    live.delete(composite);
    composite.sprite.parent?.removeChild(composite.sprite);
    TextureManager.Instance.removeTexture(composite.textureId);
    composite.texture.delete();
}

/** The composites whose root is no longer in a scene: what `drop` is told to let go (the root clears its own). */
export function sweepComposites(drop: (root: Node) => void): void {
    for (const [, root] of live) if (!root.scene) drop(root);
}

/** Every composite, gone: a play session starting or ending. */
export function clearComposites(drop: (root: Node) => void): void {
    for (const [, root] of [...live]) drop(root);
}

/** How many composites are alive: for tests. */
export function liveCompositeCount(): number { return live.size; }
