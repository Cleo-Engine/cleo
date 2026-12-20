// What the embedding page can ask of a running application (protocol.ts EmbedRequest): find nodes, read and write their
// properties, move the camera, pick, switch scenes, emit events. Each request is answered from the live scene; a
// refusal is an EmbedError whose message the page sees.
//
// Engine-facing only (no DOM, no postMessage): the bridge (bridge.ts) supplies what needs the page — the view size,
// the capture, the event channel — through EmbedHost, and the tests a headless one.

import {
  CameraNode, CameraRigNode, App, MathUtils, Raycaster, aimFromDirection, compilePropertyPath, isTransformPath, liveNodeAtPath, livePathOf,
  type CleoEngine, type Node, type Scene,
} from 'cleo';
import { quat, vec3 } from 'gl-matrix';
import {
  permissionFor, toWire, type ElementInfo, type ElementSelector,
  type CameraState, type CaptureResult, type EmbedPermission, type EmbedRequest, type NodeInfo, type NodeSelector,
  type PickHit, type Vec3,
} from './protocol';

/** A request the application refuses, with the reason the page is told. */
export class EmbedError extends Error {}

/** What the commands need from around them. */
export interface EmbedHost {
  engine: CleoEngine;
  currentSceneName(): string;
  /** The view's size in CSS pixels: what a pick's `x` and `y` are measured in. Null before it is laid out. */
  viewSize(): { width: number; height: number } | null;
  /** An image of the view as the player sees it. Absent: capture is refused. */
  capture?(maxSize: number, format: 'png' | 'jpeg'): Promise<CaptureResult>;
  /** Emit `name` on the application's `host` channel, as `host:<name>`. */
  emitEvent(name: string, payload: unknown): void;
  /** Turn the pick and hover notices on or off. */
  watchPicks?(click: boolean, hover: boolean): void;
  /** The Live data feature's hub, when the application has it. */
  data?: { push(source: string, records: unknown): void; auth(source: string, token: string): void };
}

/** An Element Model's batches (the elements feature's ELEMENT_CHUNK_PREFIX): picked, then reported as the model. */
const ELEMENT_CHUNK = '__element_chunk__';
/** The parts of a Model node read from a URL (engine URL_PART_PREFIX): picked, then reported as that node. */
const CONTENT_PART = '__content_part__';

/** What an Element Model offers the page (duck-typed: the elements feature is a chunk this part does not import). */
interface Elements {
  elementCount: number;
  elements: { globalIds: string[]; names: string[]; types: string[] };
  element(index: number): ElementInfo | null;
  findElement(key: string): number;
  elementProperties(index: number): unknown;
  elementOfHit(node: Node, triangle: number | undefined): number;
  isElementVisible(index: number): boolean;
  setElementLook(index: number, look: 'color' | 'visible' | 'highlight' | 'ghost', value: unknown): boolean;
  isolate(elements: readonly number[] | null): void;
  clearLooks(): void;
}
const isElements = (n: unknown): n is Elements & Node =>
  !!n && typeof (n as Elements).elementOfHit === 'function' && typeof (n as Elements).setElementLook === 'function';

/** Nodes the page never sees in a search: the engine's own (`__terrain_chunk__3`, `__editor__…`). */
const isInternal = (node: Node) => node.name.startsWith('__');

/** `value` as plain data for the page (protocol.ts toWire), a node as its {@link NodeInfo}. */
export function wireValue(scene: Scene | null | undefined, value: unknown): unknown {
  return toWire(value, obj => (scene && isNode(obj) ? nodeInfo(scene, obj) : undefined));
}

export function nodeInfo(scene: Scene, node: Node): NodeInfo {
  return { id: node.id, path: livePathOf(scene.root, node) ?? '', name: node.name, type: node.nodeType };
}

/** Every node `select` names, in scene order, at most `limit` of them. */
export function selectNodes(scene: Scene, select: NodeSelector, limit = 1000): Node[] {
  if (typeof select === 'string') return pathNode(scene, select);
  if (!select || typeof select !== 'object') throw new EmbedError('A node is named by a path, or by { id }, { path }, { name } or { group }.');
  if ('id' in select) {
    const node = scene.getNodeById(String(select.id));
    return node ? [node] : [];
  }
  if ('path' in select) return pathNode(scene, String(select.path));
  if ('name' in select) return scene.getNodesByName(String(select.name)).filter(n => !isInternal(n)).slice(0, limit);
  if ('group' in select) return scene.nodesInGroup(String(select.group)).filter(n => !isInternal(n)).slice(0, limit);
  throw new EmbedError('A node is named by a path, or by { id }, { path }, { name } or { group }.');
}

function pathNode(scene: Scene, path: string): Node[] {
  const trimmed = path.replace(/^\/+|\/+$/g, '');
  const node = liveNodeAtPath(scene.root, trimmed);
  return node ? [node] : [];
}

function describe(select: NodeSelector): string {
  if (typeof select === 'string') return `'${select}'`;
  const [key, value] = Object.entries(select ?? {})[0] ?? ['node', '?'];
  return `${key} '${value}'`;
}

/** The one node `select` names. Refuses none, and several. */
export function selectOne(scene: Scene, select: NodeSelector): Node {
  const nodes = selectNodes(scene, select, 2);
  if (nodes.length === 0) throw new EmbedError(`No node ${describe(select)} in the running scene.`);
  if (nodes.length > 1) throw new EmbedError(`${describe(select)} names several nodes: use find, then a path or an id.`);
  return nodes[0];
}

const v3 = (v: ArrayLike<number>): Vec3 => [v[0], v[1], v[2]];

function readVec3(value: unknown, what: string): Vec3 {
  if (Array.isArray(value) && value.length >= 3 && value.slice(0, 3).every(n => typeof n === 'number' && Number.isFinite(n)))
    return [value[0], value[1], value[2]];
  throw new EmbedError(`${what} must be three finite numbers, [x, y, z].`);
}

/** The nearest node under the view point (`x`, `y`) in CSS pixels, through the active camera. */
export function pickAt(scene: Scene, x: number, y: number, size: { width: number; height: number } | null): PickHit | null {
  const camera = scene.activeCamera?.camera;
  if (!camera || !size || size.width <= 0 || size.height <= 0) return null;
  if (!Number.isFinite(x) || !Number.isFinite(y)) throw new EmbedError('A pick takes finite x and y, in CSS pixels of the view.');
  const ray = Raycaster.screenToRay(x, y, size.width, size.height, camera);
  const nodes = [...scene.nodes].filter(isDrawn);
  // A hit on an Element Model's batch is a hit on the model, at one of its elements; one on a hidden element is none.
  let owner: (Elements & Node) | null = null, element: ElementInfo | null = null;
  const hit = Raycaster.raycast(ray, nodes, Infinity, true).find(h => {
    owner = h.node.name.startsWith(ELEMENT_CHUNK) && isElements(h.node.parent) ? h.node.parent : null;
    if (!owner) { element = null; return true; }
    const index = owner.elementOfHit(h.node, h.triangle);
    if (index >= 0 && !owner.isElementVisible(index)) return false;
    element = owner.element(index);
    return true;
  });
  if (!hit) return null;
  // A Point Cloud names the point (duck-typed: the point clouds feature is a chunk this part does not import).
  const pointOf = (hit.node as { pointInfo?: (i: number) => { color: number[]; intensity: number; classification: number } | null }).pointInfo;
  const scanPoint = pointOf && hit.instance !== undefined ? pointOf.call(hit.node, hit.instance) : null;
  const model = hit.node.name.startsWith(CONTENT_PART) && hit.node.parent ? hit.node.parent : null;
  // A Volume Scan names the value there, its unit and the label (duck-typed, as the point cloud).
  type VolumeSampleOf = (o: ArrayLike<number>, d: ArrayLike<number>, maxT: number) => { sample: { value: number; unit: string; label: number; labelName: string } } | null;
  const sampleOf = (hit.node as { pickSample?: VolumeSampleOf }).pickSample;
  const volumePoint = sampleOf ? sampleOf.call(hit.node, ray.origin, ray.direction, Infinity)?.sample ?? null : null;
  return {
    node: nodeInfo(scene, owner ?? model ?? hit.node),
    point: v3(hit.point),
    distance: hit.distance,
    ...(hit.instance !== undefined ? { instance: hit.instance } : {}),
    ...(element ? { element } : {}),
    ...(scanPoint ? { scanPoint: { color: [...scanPoint.color], intensity: scanPoint.intensity, classification: scanPoint.classification } } : {}),
    ...(volumePoint ? { volumePoint: { value: volumePoint.value, unit: volumePoint.unit, label: volumePoint.label, labelName: volumePoint.labelName } } : {}),
  };
}

/**
 * Whether a pick can land on `node`: something the player sees drawn — a model, a sprite, or a node with a ray test
 * of its own (an Instanced Model). Not a group, a camera, a light or a sound, which the raycaster would otherwise hit
 * as a unit box around their origin; not the engine's own nodes (`__terrain_chunk__…`, `__editor__…`).
 */
function isDrawn(node: Node): boolean {
  if (node.name.startsWith(ELEMENT_CHUNK) || node.name.startsWith(CONTENT_PART)) return true;
  if (node.name.startsWith('__')) return false;
  if (node.nodeType === 'model' || node.nodeType === 'sprite') return true;
  return typeof (node as { raycastNode?: unknown }).raycastNode === 'function';
}

/** Put `node` at `position`, looking at `target` (the rig convention: rotation = fromEuler(pitch, yaw, 0)). */
export function aimNode(node: Node, position: Vec3, target: Vec3): void {
  node.setWorldPosition(position);
  const dir = vec3.fromValues(target[0] - position[0], target[1] - position[1], target[2] - position[2]);
  if (vec3.length(dir) >= 1e-6) {
    const { yaw, pitch } = aimFromDirection(dir);
    node.setWorldQuaternion(quat.fromEuler(quat.create(), pitch, yaw, 0));
  }
  settle(node);
}

/**
 * The camera rig that drives `cam`, if one does: a rig rewrites its camera every frame, so a camera under one is
 * moved by moving the rig (CameraRigNode.flyTo), or it would be put back at once.
 */
export function rigDriving(cam: CameraNode): CameraRigNode | null {
  for (let n = cam.parent; n; n = n.parent) if (n instanceof CameraRigNode) return n.camera === cam ? n : null;
  return null;
}

/** Bring `node`'s world transform up to date now, so what is read back is where it was put, not last frame's. */
function settle(node: Node): void {
  node.updateTransforms(node.parent ? node.parent.worldTransform : null);
}

export interface EmbedCommands {
  run(request: EmbedRequest): Promise<unknown>;
  /** Stop what runs over frames (a camera flight). */
  dispose(): void;
}

/** The commands, under the page's `permissions`. */
export function createEmbedCommands(host: EmbedHost, permissions: Record<EmbedPermission, boolean>): EmbedCommands {
  let stopFlight: (() => void) | null = null;
  /** The scene a flight runs in: a flight whose scene was left never gets its last frame, so it is ended by hand. */
  let flightScene: Scene | null = null;

  const scene = (): Scene => {
    const s = host.engine.scene;
    if (!s) throw new EmbedError('No scene is running.');
    return s;
  };
  const wire = (value: unknown) => wireValue(host.engine.scene, value);

  const cameraNode = (): CameraNode => {
    const cam = scene().activeCamera;
    if (!cam) throw new EmbedError('The scene has no active camera.');
    return cam;
  };

  const cameraState = (): CameraState => {
    const cam = host.engine.scene?.activeCamera;
    if (!cam) return { node: null, position: [0, 0, 0], forward: [0, 0, 1], fov: 0 };
    return { node: nodeInfo(scene(), cam), position: v3(cam.worldPosition), forward: v3(cam.worldForward), fov: cam.camera.fov };
  };

  /** Put the camera a rig drives at `position` looking at `target` now, and the camera where the rig put it. */
  const placeRig = (rig: CameraRigNode, position: Vec3, target: Vec3): void => {
    void rig.flyTo(position, target, 0);
    rig.lateUpdate(0, true);
  };

  const fly = (position: Vec3, target: Vec3, seconds: number): Promise<void> => {
    stopFlight?.();
    const active = scene();
    const cam = cameraNode();
    const rig = rigDriving(cam);
    if (rig) {
      if (!(seconds > 0)) { placeRig(rig, position, target); return Promise.resolve(); }
      const flight = rig.flyTo(position, target, seconds);
      const finish = () => { rig.stopFlight(); if (stopFlight === finish) { stopFlight = null; flightScene = null; } };
      stopFlight = finish;
      flightScene = active;
      return flight.then(() => { if (stopFlight === finish) { stopFlight = null; flightScene = null; } });
    }
    if (!(seconds > 0)) { aimNode(cam, position, target); return Promise.resolve(); }
    const fromPos = v3(cam.worldPosition);
    const reach = Math.hypot(target[0] - position[0], target[1] - position[1], target[2] - position[2]) || 1;
    const fwd = cam.worldForward;
    const fromTarget: Vec3 = [fromPos[0] + fwd[0] * reach, fromPos[1] + fwd[1] * reach, fromPos[2] + fwd[2] * reach];
    let t = 0;
    return new Promise(resolve => {
      const remove = active.addLateUpdate((_delta, unscaled) => {
        t = Math.min(1, t + unscaled / seconds);
        const k = MathUtils.smoothstep(0, 1, t);
        const lerp3 = (a: Vec3, b: Vec3): Vec3 => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
        aimNode(cam, lerp3(fromPos, position), lerp3(fromTarget, target));
        if (t >= 1) finish();
      });
      const finish = () => { remove(); if (stopFlight === finish) { stopFlight = null; flightScene = null; } resolve(); };
      stopFlight = finish;
      flightScene = active;
    });
  };

  async function run(request: EmbedRequest): Promise<unknown> {
    if (!request || typeof request !== 'object' || typeof request.type !== 'string') throw new EmbedError('A request needs a type.');
    if (stopFlight && flightScene !== host.engine.scene) stopFlight();
    const needs = permissionFor(request.type);
    if (needs && !permissions[needs])
      throw new EmbedError(`This application does not let the page ${PERMISSION_TEXT[needs]} (Options ▸ Project ▸ Publishing ▸ Embedding).`);

    switch (request.type) {
      case 'scene.list': return App.sceneNames();
      case 'scene.current': return host.currentSceneName();
      case 'scene.load':
      case 'scene.preload': {
        const name = String(request.name ?? '');
        if (!App.sceneNames().includes(name)) throw new EmbedError(`The application has no scene '${name}'.`);
        if (request.type === 'scene.preload') return App.preloadScene(name);
        stopFlight?.();
        await App.loadScene(name, request.loadingScreen === undefined ? {} : { loadingScreen: !!request.loadingScreen });
        return host.currentSceneName();
      }

      case 'node.find': {
        const s = scene();
        const limit = Math.max(1, Math.min(10_000, Math.floor(Number(request.limit) || 1000)));
        return selectNodes(s, request.select, limit).map(n => nodeInfo(s, n));
      }
      case 'node.get': {
        const node = selectOne(scene(), request.node);
        const paths = Array.isArray(request.paths) ? request.paths.map(String) : [];
        const out: Record<string, unknown> = {};
        for (const path of paths) out[path] = wire(compilePropertyPath(node, path).get());
        return out;
      }
      case 'node.set': {
        const node = selectOne(scene(), request.node);
        const path = String(request.path ?? '');
        if (!compilePropertyPath(node, path).set(request.value))
          throw new EmbedError(`'${path}' cannot be set on '${node.name}': no such property, or a value of another kind.`);
        if (isTransformPath(path)) settle(node);
        return true;
      }
      case 'node.setVisible': {
        const node = selectOne(scene(), request.node);
        node.visible = !!request.visible;
        return true;
      }

      case 'camera.get': return cameraState();
      case 'camera.set': {
        stopFlight?.();
        const cam = cameraNode();
        const position = request.position !== undefined ? readVec3(request.position, 'position') : v3(cam.worldPosition);
        const rig = rigDriving(cam);
        if (rig) {
          // No target: keep looking the way it does, at what the rig turns about (its arm's length ahead).
          const fwd = cam.worldForward;
          const reach = Math.max(rig.armLength, 1);
          const target = request.target !== undefined ? readVec3(request.target, 'target')
            : [position[0] + fwd[0] * reach, position[1] + fwd[1] * reach, position[2] + fwd[2] * reach] as Vec3;
          placeRig(rig, position, target);
        } else if (request.target !== undefined) aimNode(cam, position, readVec3(request.target, 'target'));
        else { cam.setWorldPosition(position); settle(cam); }
        return cameraState();
      }
      case 'camera.flyTo': {
        const seconds = Number(request.seconds ?? 1);
        await fly(readVec3(request.position, 'position'), readVec3(request.target, 'target'), Number.isFinite(seconds) ? seconds : 1);
        return cameraState();
      }
      case 'camera.use': {
        const node = selectOne(scene(), request.node);
        if (!(node instanceof CameraNode)) throw new EmbedError(`'${node.name}' is not a camera.`);
        stopFlight?.();
        scene().setActiveCamera(node);
        return cameraState();
      }

      case 'pick': return pickAt(scene(), Number(request.x), Number(request.y), host.viewSize());
      case 'pick.watch':
        host.watchPicks?.(!!request.click, !!request.hover);
        return true;

      case 'events.emit': {
        const name = String(request.name ?? '');
        if (!/^[A-Za-z_][\w.-]*$/.test(name)) throw new EmbedError(`'${name}' is not an event name: letters, digits, '_', '-' and '.'.`);
        host.emitEvent(name, request.payload ?? null);
        return true;
      }

      case 'game.pause': App.pause(); return true;
      case 'game.resume': App.resume(); return true;
      case 'game.timeScale': {
        const value = Number(request.value);
        if (!Number.isFinite(value) || value < 0) throw new EmbedError('The time scale is a number of 0 or more.');
        App.timeScale = value;
        return App.timeScale;
      }

      case 'capture': {
        if (!host.capture) throw new EmbedError('This player cannot capture its view.');
        const maxSize = Math.max(64, Math.min(4096, Math.floor(Number(request.maxSize) || 1024)));
        return host.capture(maxSize, request.format === 'jpeg' ? 'jpeg' : 'png');
      }

      case 'elements.find': {
        const model = elementsOf(scene(), request.node);
        const text = String(request.text ?? '').trim().toLowerCase();
        const limit = Math.max(1, Math.min(10_000, Math.floor(Number(request.limit) || 100)));
        const out: ElementInfo[] = [];
        const t = model.elements;
        for (let i = 0; i < model.elementCount && out.length < limit; i++)
          if (!text || t.globalIds[i].toLowerCase() === text || t.names[i].toLowerCase().includes(text) || t.types[i].toLowerCase().includes(text)) out.push(model.element(i)!);
        return out;
      }
      case 'elements.properties': {
        const model = elementsOf(scene(), request.node);
        const i = elementIndex(model, request.element);
        return { element: model.element(i), properties: wire(model.elementProperties(i)) };
      }
      case 'elements.look': {
        const model = elementsOf(scene(), request.node);
        const look = request.look === 'visible' || request.look === 'highlight' || request.look === 'ghost' ? request.look : 'color';
        let changed = 0;
        for (const e of elementList(model, request.elements)) if (model.setElementLook(e, look, request.value)) changed++;
        return changed;
      }
      case 'elements.isolate': {
        const model = elementsOf(scene(), request.node);
        model.isolate(request.elements === null ? null : elementList(model, request.elements));
        return true;
      }
      case 'elements.clear': {
        elementsOf(scene(), request.node).clearLooks();
        return true;
      }

      case 'data.push':
      case 'data.auth': {
        if (!host.data) throw new EmbedError('This application was published without the Live data feature.');
        if (request.type === 'data.push') host.data.push(String(request.source ?? ''), request.records);
        else host.data.auth(String(request.source ?? ''), String(request.token ?? ''));
        return true;
      }

      default:
        throw new EmbedError(`Unknown request '${(request as { type: string }).type}'.`);
    }
  }

  return {
    run,
    dispose() { stopFlight?.(); },
  };
}

/** The Element Model a selector names. */
function elementsOf(scene: Scene, select: NodeSelector): Elements & Node {
  const node = selectOne(scene, select);
  if (!isElements(node)) throw new EmbedError(`'${node.name}' is not an Element Model.`);
  return node;
}

/** An element by index, or by GlobalId or name. */
function elementIndex(model: Elements, key: string | number): number {
  const i = typeof key === 'number' ? key : model.findElement(String(key));
  if (!(Number.isInteger(i) && i >= 0 && i < model.elementCount)) throw new EmbedError(`No element ${typeof key === 'number' ? `#${key}` : `'${key}'`} in this model.`);
  return i;
}

function elementList(model: Elements, keys: ElementSelector): number[] {
  if (!Array.isArray(keys)) throw new EmbedError('Elements are a list of GlobalIds, names or indexes.');
  return keys.map(k => elementIndex(model, k));
}

const PERMISSION_TEXT: Record<EmbedPermission, string> = {
  scenes: 'switch scenes',
  write: 'change the scene or the application clock',
  camera: 'move the camera',
  events: 'send events',
  data: 'send data',
  capture: 'capture the view',
};

function isNode(obj: object): obj is Node {
  return typeof (obj as Node).nodeType === 'string' && typeof (obj as Node).id === 'string' && Array.isArray((obj as Node).children);
}
