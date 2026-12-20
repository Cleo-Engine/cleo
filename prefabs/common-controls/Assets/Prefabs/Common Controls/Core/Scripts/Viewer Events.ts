import { Events, Input, type Node } from 'cleo'

/**
 * What the viewer cameras and tools say to each other, on the `viewer` channel. A tool asks; the camera the view is
 * looked through (the live one) does it. The application's own scripts may ask too: a button of its own that flies
 * home calls `ViewerEvents.home()`.
 */
export const VIEWER = {
  /** Fly the live camera back to where it started. */
  Home: 'viewer:Home',
  /** Fit nodes in the live camera's view, or with none everything drawn. Args: nodes (or null), seconds? */
  Fit: 'viewer:Fit',
  /** Turn the live camera about a point, closing in on it. Args: point [x, y, z], seconds? */
  Focus: 'viewer:Focus',
  /** Fly the live camera to `eye`, looking at `target`. Args: eye, target, seconds? */
  FlyTo: 'viewer:FlyTo',
  /** Look through another viewer camera. Args: the camera's node (a viewer camera, or a Walkthrough's view) */
  Use: 'viewer:Use',
  /** The live camera's projection. Args: 'perspective', 'orthographic' or 'toggle' */
  Projection: 'viewer:Projection',
  /**
   * Which pointer tool takes clicks in the view: 'measure', or '' for the default one (the Inspector, when the scene
   * has one). Args: name
   */
  Tool: 'viewer:Tool',
  /** Sent when the view changes camera. Args: the viewer camera now looked through */
  CameraChanged: 'viewer:CameraChanged',
  /** Sent by a live camera that changes projection. Args: 'perspective' or 'orthographic' */
  ProjectionChanged: 'viewer:ProjectionChanged',
} as const

/** The group every viewer camera joins, so a bar can list them and a tool can find the live one. */
export const VIEWER_CAMERA_GROUP = 'viewer camera'

/** Asking the viewer cameras and tools from a script. */
export const ViewerEvents = {
  home(): void { Events.emit(VIEWER.Home) },
  fit(nodes: readonly Node[] | null = null, seconds?: number): void { Events.emit(VIEWER.Fit, nodes, seconds) },
  focus(point: readonly number[], seconds?: number): void { Events.emit(VIEWER.Focus, point, seconds) },
  flyTo(eye: readonly number[], target: readonly number[], seconds?: number): void { Events.emit(VIEWER.FlyTo, eye, target, seconds) },
  use(camera: Node): void { Events.emit(VIEWER.Use, camera) },
  projection(mode: 'perspective' | 'orthographic' | 'toggle'): void { Events.emit(VIEWER.Projection, mode) },
  tool(name: string): void { Events.emit(VIEWER.Tool, name) },
}

/** What a viewer camera tells a bar about itself, duck-typed so a camera of any kind can take part. */
export interface ViewerCameraLike extends Node {
  /** Its kind, for its button: 'orbit', 'fly', 'map' or 'walk'. */
  readonly viewerKind: string
  /** The name its button shows. */
  readonly viewerLabel: string
  /** Whether the view is looked through it now. */
  readonly isLive: boolean
}

/** The viewer cameras in a scene, in the order the tree holds them. */
export function viewerCameras(scene: { nodesInGroup(group: string): Iterable<Node> } | null): ViewerCameraLike[] {
  if (!scene) return []
  const out: ViewerCameraLike[] = []
  for (const node of scene.nodesInGroup(VIEWER_CAMERA_GROUP)) {
    const cam = node as ViewerCameraLike
    if (typeof cam.viewerKind === 'string') out.push(cam)
  }
  return out
}

/** The viewer camera the view is looked through now, or null. */
export function liveViewerCamera(scene: { nodesInGroup(group: string): Iterable<Node> } | null): ViewerCameraLike | null {
  return viewerCameras(scene).find(c => c.isLive) ?? null
}

let viewDragging = false

/** Whether a viewer camera holds the mouse now, for a drag in the view. */
export function isViewDragging(): boolean { return viewDragging }

/** A viewer camera takes the mouse for a drag in the view, or gives it back (Viewer Camera's own). */
export function setViewDragging(on: boolean): void { viewDragging = on }

/**
 * Keep the mouse free, so a click selects or measures and never captures the pointer: what a viewer's tools call every
 * frame (the host may arm capture-on-click again: a menu closing, the scene starting). While a viewer camera holds the
 * mouse for a drag, it is left to the camera.
 */
export function keepMouseFree(): void {
  if (!viewDragging) Input.releaseMouse()
}
