import { CameraRigNode, Input, type Node } from 'cleo'
import { attribute, onEvent } from 'cleo/decorators'
import { VIEWER_CAMERA_GROUP, keepMouseFree } from '@/Prefabs/Common Controls/Core/Scripts/Viewer Events'

/**
 * The visitor's eyes: the first-person camera rig on the Walkthrough Visitor, taking part with the viewer cameras. A
 * viewpoints bar gives it a button, and the view switches to it there (Viewer Events `use`). While the view is looked
 * through another camera, the visitor stands still and its keys are the other camera's.
 */
export default class WalkViewNode extends CameraRigNode {
  /** The name its button shows. */
  @attribute label = 'Walk'
  /** Look through it when the scene starts. Off: a viewer camera stays the view until this is chosen. */
  @attribute liveOnStart = false

  /** Its kind, for its button. */
  viewerKind = 'walk'

  /** The name its button shows. */
  get viewerLabel(): string { return this.label || this.name }

  /** Whether the view is looked through it now. */
  get isLive(): boolean {
    const cam = this.camera
    return !!cam && this.scene?.activeCamera?.id === cam.id
  }

  onStart() {
    this.addToGroup(VIEWER_CAMERA_GROUP)
    if (this.liveOnStart) this.use()
  }

  onUpdate() {
    // Drag to look, as in a viewer: a click never takes the mouse away (every frame: the host may arm it again).
    if (this.isLive) keepMouseFree()
  }

  /** Look through it. */
  use(): void {
    const cam = this.camera
    if (!cam || !this.scene) return
    cam.active = true
    this.scene.setActiveCamera(cam)
  }

  @onEvent('viewer:Use') private _walkOnUse(camera: Node | null) {
    if (camera && camera.id === this.id) this.use()
  }
}
