// What a web page that embeds a published application and the application's embed bridge say to each other.
//
// The page loads the application in an iframe and drives it through cleo-embed.js (sdk.ts). The application runs its
// bridge (bridge.ts) when it was published with embedding on (Options ▸ Project ▸ Publishing ▸ Embedding). They talk
// with postMessage, every message tagged `cleo: EMBED_PROTOCOL` so the page's other traffic is told apart.
//
//   page ─ hello ──────────────▶ application       the application answers `ready` (or `refused`, for an origin it does
//   not allow) page ─ request{id, request} ▶ application      the application answers `result{id, ok, value | error}`
//   page ◀──────────── event ─── application       a script's Events.emit('host:Name', payload)
//   page ◀──────────── notice ── application       a pick, a hover, a scene that started
//
// Pure: no DOM, no engine. The SDK, the bridge and the tests all import it.

/** The protocol version. A page and an application that disagree still talk; each reads the other's from `hello` / `ready`. */
export const EMBED_PROTOCOL = 1;

/** What the embedding page may ask of the application, each switched in Options ▸ Project ▸ Publishing ▸ Embedding. Reading is always allowed. */
export type EmbedPermission = 'scenes' | 'write' | 'camera' | 'events' | 'data' | 'capture';

export const EMBED_PERMISSIONS: readonly EmbedPermission[] = ['scenes', 'write', 'camera', 'events', 'data', 'capture'];

/** `config.embed` in a published application: Options ▸ Project ▸ Publishing ▸ Embedding. */
export interface EmbedConfig {
  enabled: boolean;
  /**
   * The origins of the pages that may drive the application (`https://dashboard.example.com`). `'*'` lets any page in;
   * an empty list lets none (the application still runs inside a frame, undriven).
   */
  allowedOrigins: string[];
  permissions: Record<EmbedPermission, boolean>;
}

export const DEFAULT_EMBED_CONFIG: EmbedConfig = {
  enabled: false,
  allowedOrigins: [],
  permissions: { scenes: true, write: true, camera: true, events: true, data: true, capture: true },
};

/** `raw` as an embed config: what it does not say comes from {@link DEFAULT_EMBED_CONFIG}. */
export function parseEmbedConfig(raw: unknown): EmbedConfig {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>;
  const permissions = { ...DEFAULT_EMBED_CONFIG.permissions };
  for (const p of EMBED_PERMISSIONS) if (typeof r.permissions?.[p] === 'boolean') permissions[p] = r.permissions[p];
  return {
    enabled: r.enabled === true,
    allowedOrigins: Array.isArray(r.allowedOrigins)
      ? r.allowedOrigins.filter((o: unknown): o is string => typeof o === 'string' && o.trim() !== '').map((o: string) => normalizeOrigin(o))
      : [],
    permissions,
  };
}

/** An origin as the browser reports one: scheme, host and port, no path, no trailing slash. `'*'` stays itself. */
export function normalizeOrigin(origin: string): string {
  const o = origin.trim();
  if (o === '*') return o;
  try { return new URL(o).origin; } catch { return o.replace(/\/+$/, ''); }
}

/** Whether a page at `origin` may drive the application. */
export function originAllowed(origin: string, allowed: readonly string[]): boolean {
  return allowed.includes('*') || allowed.includes(origin);
}

// ---- Values on the wire ---------------------------------------------------------------------------------

/** A node as the page sees it. `path` is its name path from the scene root, `Torch#1` for the second "Torch". */
export interface NodeInfo {
  id: string;
  path: string;
  name: string;
  type: string;
}

/**
 * Which node a command acts on: a name path from the scene root (`'Building/Floor 2/Pump'`), or one of the
 * object forms. `name` and `group` may match several nodes; a command that needs one refuses then.
 */
export type NodeSelector = string | { id: string } | { path: string } | { name: string } | { group: string };

export type Vec3 = [number, number, number];

/** One part of an Element Model (a building's wall, a plant's pump), as the page sees it. */
export interface ElementInfo {
  index: number;
  /** Its id in its source: an IFC GlobalId. */
  globalId: string;
  name: string;
  type: string;
  /** Its type's name in its source (`Basic Wall:Exterior 300`), '' for none; absent from an older application. */
  typeName?: string;
  storey: string | null;
}

/** A world hit under a point of the view. */
export interface PickHit {
  node: NodeInfo;
  point: Vec3;
  distance: number;
  /** Which copy of an Instanced Model was hit. */
  instance?: number;
  /** Which element of an Element Model was hit. */
  element?: ElementInfo;
  /** What the point of a Point Cloud that was hit is: its scan colour (0..255), intensity and class. */
  scanPoint?: { color: number[]; intensity: number; classification: number };
  /** What a Volume Scan holds where it was hit: its value, the value's unit, and the label there (0 and '' for none). */
  volumePoint?: { value: number; unit: string; label: number; labelName: string };
}

/** Elements of an Element Model, by GlobalId (or name) or by index. */
export type ElementSelector = (string | number)[];

export interface CameraState {
  node: NodeInfo | null;
  position: Vec3;
  /** The unit direction the camera looks along. */
  forward: Vec3;
  fov: number;
}

export interface CaptureResult { data: string; mimeType: string; width: number; height: number }

// ---- Requests -------------------------------------------------------------------------------------------

export type EmbedRequest =
  | { type: 'scene.list' }
  | { type: 'scene.current' }
  | { type: 'scene.load'; name: string; loadingScreen?: boolean }
  | { type: 'scene.preload'; name: string }
  | { type: 'node.find'; select: NodeSelector; limit?: number }
  | { type: 'node.get'; node: NodeSelector; paths: string[] }
  | { type: 'node.set'; node: NodeSelector; path: string; value: unknown }
  | { type: 'node.setVisible'; node: NodeSelector; visible: boolean }
  | { type: 'camera.get' }
  | { type: 'camera.set'; position?: Vec3; target?: Vec3 }
  | { type: 'camera.flyTo'; position: Vec3; target: Vec3; seconds?: number }
  | { type: 'camera.use'; node: NodeSelector }
  | { type: 'pick'; x: number; y: number }
  | { type: 'pick.watch'; click: boolean; hover: boolean }
  | { type: 'events.emit'; name: string; payload?: unknown }
  | { type: 'game.pause' }
  | { type: 'game.resume' }
  | { type: 'game.timeScale'; value: number }
  | { type: 'capture'; maxSize?: number; format?: 'png' | 'jpeg' }
  | { type: 'elements.find'; node: NodeSelector; text: string; limit?: number }
  | { type: 'elements.properties'; node: NodeSelector; element: string | number }
  | { type: 'elements.look'; node: NodeSelector; elements: ElementSelector; look: 'color' | 'visible' | 'highlight' | 'ghost'; value: unknown }
  | { type: 'elements.isolate'; node: NodeSelector; elements: ElementSelector | null }
  | { type: 'elements.clear'; node: NodeSelector }
  | { type: 'data.push'; source: string; records: unknown }
  | { type: 'data.auth'; source: string; token: string };

export type EmbedRequestType = EmbedRequest['type'];

/** The permission a request needs, or null for a read every embedding page may do. */
export function permissionFor(type: EmbedRequestType): EmbedPermission | null {
  switch (type) {
    case 'scene.load': case 'scene.preload': return 'scenes';
    case 'node.set': case 'node.setVisible': return 'write';
    case 'elements.look': case 'elements.isolate': case 'elements.clear': return 'write';
    case 'camera.set': case 'camera.flyTo': case 'camera.use': return 'camera';
    case 'events.emit': return 'events';
    case 'game.pause': case 'game.resume': case 'game.timeScale': return 'write';
    case 'capture': return 'capture';
    case 'data.push': case 'data.auth': return 'data';
    default: return null;
  }
}

// ---- Messages -------------------------------------------------------------------------------------------

/** What the page sends. */
export type PageMessage =
  | { cleo: number; type: 'hello'; protocol: number }
  | { cleo: number; type: 'request'; id: number; request: EmbedRequest };

/** The application's answer to `hello`: who it is. */
export interface ReadyInfo {
  protocol: number;
  /** The application data format its player reads (playerContract.json). */
  contract: number;
  scenes: string[];
  scene: string;
  permissions: Record<EmbedPermission, boolean>;
}

export type Notice =
  | { kind: 'pick'; hit: PickHit | null; x: number; y: number }
  | { kind: 'hover'; hit: PickHit | null; x: number; y: number }
  | { kind: 'scene'; scene: string };

/** What the application sends. */
export type GameMessage =
  | ({ cleo: number; type: 'ready' } & ReadyInfo)
  | { cleo: number; type: 'refused'; reason: string }
  | { cleo: number; type: 'result'; id: number; ok: true; value: unknown }
  | { cleo: number; type: 'result'; id: number; ok: false; error: string }
  | { cleo: number; type: 'event'; name: string; payload: unknown }
  | { cleo: number; type: 'notice'; notice: Notice };

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object';

/** Whether `data` is one of this protocol's messages (any version): it carries a numeric `cleo` and a `type`. */
export function isEmbedMessage(data: unknown): data is { cleo: number; type: string } {
  return isObject(data) && typeof data.cleo === 'number' && typeof data.type === 'string';
}

export function isPageMessage(data: unknown): data is PageMessage {
  if (!isEmbedMessage(data)) return false;
  const d = data as Record<string, unknown>;
  if (d.type === 'hello') return typeof d.protocol === 'number';
  if (d.type === 'request') return typeof d.id === 'number' && isObject(d.request) && typeof d.request.type === 'string';
  return false;
}

export function isGameMessage(data: unknown): data is GameMessage {
  if (!isEmbedMessage(data)) return false;
  switch ((data as Record<string, unknown>).type) {
    case 'ready': case 'refused': case 'result': case 'event': case 'notice': return true;
    default: return false;
  }
}

/** How deep {@link toWire} walks into objects and arrays, and how many items of one it keeps. */
const WIRE_DEPTH = 6;
const WIRE_ITEMS = 10_000;

/**
 * `value` as something structured clone carries and a page can use: numbers, strings, booleans and null as they
 * are; typed arrays as number arrays; a Map as an object; arrays and plain objects walked (to a depth, keeping a
 * bounded number of items). `replace` may stand in for an engine object first (a node becomes its
 * {@link NodeInfo}); anything else that is not plain data becomes a short description. Never throws.
 */
export function toWire(value: unknown, replace?: (v: object) => unknown, depth = 0): unknown {
  if (value === null || value === undefined) return null;
  switch (typeof value) {
    case 'string': case 'boolean': return value;
    case 'number': return Number.isFinite(value) ? value : null;
    case 'bigint': return Number(value);
    case 'function': case 'symbol': return null;
  }
  const obj = value as object;
  const replaced = replace?.(obj);
  if (replaced !== undefined) return replaced;
  if (ArrayBuffer.isView(obj) && !(obj instanceof DataView)) {
    const a = obj as unknown as { length: number; subarray(s: number, e: number): ArrayLike<number> } & ArrayLike<number>;
    return Array.from(a.length > WIRE_ITEMS ? a.subarray(0, WIRE_ITEMS) : a, Number);
  }
  if (depth >= WIRE_DEPTH) return null;
  if (Array.isArray(obj)) return obj.slice(0, WIRE_ITEMS).map(v => toWire(v, replace, depth + 1));
  if (obj instanceof Map) {
    const out: Record<string, unknown> = {};
    let n = 0;
    for (const [k, v] of obj) {
      if (n++ >= WIRE_ITEMS) break;
      out[String(k)] = toWire(v, replace, depth + 1);
    }
    return out;
  }
  if (obj instanceof Set) return [...obj].slice(0, WIRE_ITEMS).map(v => toWire(v, replace, depth + 1));
  const proto = Object.getPrototypeOf(obj);
  if (proto !== Object.prototype && proto !== null) {
    try { return `${(obj as any).constructor?.name ?? 'Object'}`; } catch { return null; }
  }
  const out: Record<string, unknown> = {};
  let n = 0;
  for (const key of Object.keys(obj)) {
    if (n++ >= WIRE_ITEMS) break;
    out[key] = toWire((obj as Record<string, unknown>)[key], replace, depth + 1);
  }
  return out;
}
