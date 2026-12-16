// Play in window: the messages between Studio and the application window (play.html, src/player/session.tsx).
//
// Both pages are the same origin and the same browser session — on the desktop and on the web — so they
// talk over one BroadcastChannel and hand the application's bytes over through IndexedDB (sessionStore.ts). Every
// message names its session, because a BroadcastChannel reaches EVERY same-origin page: a second editor tab,
// a second application window, the Creator.
//
// Pure: no DOM, no engine import. Both pages import it, and so do the tests.

export const PLAY_CHANNEL = 'cleo-play';

/** The query parameter play.html reads its session id from. */
export const SESSION_PARAM = 'session';

/** What Studio tells the application window. */
export type EditorCommand =
  /** The application's bytes are in the session store: boot (ignored once booted). */
  | { type: 'data-ready' }
  | { type: 'pause' }
  | { type: 'resume' }
  /** Load the session's bytes again: Studio has just written a rebuilt application under the same id. */
  | { type: 'restart' }
  /** Close the window (a web popup closes itself; the desktop shell closes its window regardless). */
  | { type: 'stop' }
  /** Bring the window forward, where the platform lets a page do that. */
  | { type: 'focus' }
  /** Answer with `pong` and the current state. */
  | { type: 'ping' }
  /** Scripts saved in Studio while the application runs: put them on the running application (hot reload, scriptReload.ts). */
  | { type: 'scripts'; scripts: ChangedScript[] }
  /**
   * Studio's Game tree (liveTree.ts): while `watch`, send the running scene's tree when it changes (`live-tree`), and
   * node `inspect`'s detail when that changes (`live-node`). Sent again with `watch: false` to stop.
   */
  | { type: 'live-watch'; watch: boolean; inspect: string | null }
  /** Change a node of the running application from the Application tree's inspector. */
  | { type: 'live-edit'; id: string; edit: LiveEdit }
  /** A screenshot of the application as it runs, for the agent (agentBridge/shots.ts): answered with `capture-result`. */
  | { type: 'capture'; reqId: number; maxSize: number; format: 'jpeg' | 'png' };

// ---- The running application's tree (Studio's Application tree) ---------------------------------------------------

/** One node of the running application's tree. A tree lists them depth first, each after its parent. */
export interface LiveTreeNode {
  id: string;
  name: string;
  /** Its node type (`'model'`, `'light'`...). */
  type: string;
  depth: number;
  /** How many children it has. */
  children: number;
  /** Its own visibility is off. */
  hidden?: true;
  /** In the scene, not spawned (a dormant node waiting for a script). */
  dormant?: true;
  /** The class name of the script it runs. */
  script?: string;
}

export interface LiveTree {
  /** The running scene's name. */
  scene: string;
  nodes: LiveTreeNode[];
  /** How many nodes the scene has: more than `nodes` holds when a huge scene's list was cut short. */
  total: number;
}

/** A value of the running application as it crosses the channel: one Studio can edit, or a preview of one it cannot. */
export type LiveValue =
  | { kind: 'number'; value: number }
  | { kind: 'boolean'; value: boolean }
  | { kind: 'string'; value: string }
  | { kind: 'vector'; value: number[] }
  | { kind: 'node'; id: string; name: string }
  | { kind: 'other'; text: string };

/** What the Application tree's inspector shows of one node. */
export interface LiveNodeDetail {
  id: string;
  name: string;
  type: string;
  spawned: boolean;
  /** Local transform: position, rotation (Euler degrees), scale. */
  position: number[];
  rotation: number[];
  scale: number[];
  /** Its own visibility. */
  visible: boolean;
  processMode: 'inherit' | 'pausable' | 'whenPaused' | 'always' | 'disabled';
  groups: string[];
  /** The class name of the script it runs. */
  script?: string;
  /** Its script's fields, as they are now. */
  fields: { name: string; value: LiveValue }[];
}

/** One change to a running node. */
export type LiveEdit =
  | { key: 'name'; value: string }
  | { key: 'position' | 'rotation' | 'scale'; value: number[] }
  | { key: 'visible'; value: boolean }
  | { key: 'processMode'; value: LiveNodeDetail['processMode'] }
  | { key: 'field'; field: string; value: number | boolean | string | number[] };

/** A script saved while an application runs, as the application takes it (playWindow/scriptReload.ts). */
export interface ChangedScript {
  /** Its asset id: the nodes that run it link to it (their `__scriptId`). */
  assetId: string;
  /** Its module id (`/Enemies/Hollow`), when it has a project path: what an import of it names. */
  path?: string;
  source: string;
  /** A class script, which nodes run; a module is only imported. */
  kind: 'class' | 'module';
}

/** An application-side log row, flattened so it survives structured clone (see encodeLogData). */
export interface RemoteLogEntry {
  id: string;
  method: 'log' | 'info' | 'warn' | 'error' | 'debug';
  data: unknown[];
  scope: string;
  timestamp: number;
  flushKey?: string;
  /** The script line the row is about (Logger's `source`): plain data, so it crosses as-is. */
  source?: { url: string; line: number; column?: number };
}

export type RemoteLogOp =
  | { op: 'add'; entry: RemoteLogEntry }
  /** A flushed row redrawn in place (Logger's `flush`). */
  | { op: 'update'; entry: RemoteLogEntry }
  | { op: 'clear' };

export interface GameState {
  /** booting: loading or starting the entry scene; running / paused once it runs. */
  phase: 'waiting' | 'booting' | 'running' | 'paused';
  /** The running scene's name, once there is one. */
  scene?: string;
}

/** What the application window tells Studio. */
export type GameEvent =
  /** The page is up and listening (sent again after every reload, so a restart re-announces). */
  | { type: 'hello'; state: GameState }
  | { type: 'state'; state: GameState }
  | { type: 'pong'; state: GameState }
  /** Log rows, batched. */
  | { type: 'log'; ops: RemoteLogOp[] }
  /** The application could not start. */
  | { type: 'failed'; message: string; stack?: string }
  /** The page is going away. `reloading` when the application reloads itself for a restart. */
  | { type: 'bye'; reloading: boolean }
  /** Play › Multiplayer: this player's link and prediction, every second once joined (multiplayerPlay.ts). */
  | { type: 'netsync'; report: NetSyncReport }
  /** The running scene's tree, while Studio watches it and whenever it changes (see `live-watch`). */
  | { type: 'live-tree'; tree: LiveTree }
  /** The inspected node as it is now; null once it is gone. */
  | { type: 'live-node'; id: string; node: LiveNodeDetail | null }
  /** The screenshot `capture` asked for (base64 image data), or why there is none. */
  | { type: 'capture-result'; reqId: number; data?: string; mimeType?: string; width?: number; height?: number; error?: string };

/** What an application window joined to a NetSync host reports (see multiplayerPlay.PeerReport). */
export interface NetSyncReport {
  peerId: number;
  link: string;
  fallbackReason: string | null;
  rttMs: number;
  checked: number;
  corrections: number;
  maxErrorCm: number;
  ticks: number;
}

export type PlayMessage =
  | ({ to: 'game'; session: string } & EditorCommand)
  | ({ to: 'editor'; session: string } & GameEvent);

/** Whether `value` is a message of ours, for `session`, addressed to `to`. */
export function isMessageFor<T extends PlayMessage['to']>(
  value: unknown, to: T, session: string,
): value is Extract<PlayMessage, { to: T }> {
  if (!value || typeof value !== 'object') return false;
  const m = value as { to?: unknown; session?: unknown; type?: unknown };
  return m.to === to && m.session === session && typeof m.type === 'string';
}

/**
 * Web Locks that say who is alive without anyone's JavaScript having to run — a page frozen at a
 * breakpoint, crashed, or closed with no goodbye still lets go of its locks only when it is really gone.
 *   owner: held by Studio for the whole session. The application waits on it: granted = Studio is gone
 *          (closed, reloaded, stopped the session), so the application closes itself.
 *   application:  held by each application page for its lifetime. Studio waits on it: granted = that page is gone,
 *          and unless a new page says hello shortly (a reload), the window was closed.
 */
export function ownerLockName(session: string): string { return `cleo-play/${session}/owner`; }
export function gameLockName(session: string): string { return `cleo-play/${session}/game`; }

/** A fresh session id. Not a secret: it only keeps two sessions' messages apart. */
export function newSessionId(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

// ---- Log rows across the channel -------------------------------------------------------------------

/**
 * A log argument as something structured clone can carry and the console can show. Strings, numbers,
 * booleans and null pass through; an Error keeps its name, message and stack; anything else — an engine
 * node, a typed array, a function — becomes the same shallow preview the Studio console draws. Never
 * walks a value: an engine object is huge and often circular.
 */
export function encodeLogValue(value: unknown): unknown {
  if (value === null) return null;
  switch (typeof value) {
    case 'string': case 'number': case 'boolean': return value;
    case 'undefined': return 'undefined';
    case 'bigint': return `${value}n`;
    case 'symbol': return String(value);
    case 'function': return `ƒ ${(value as Function).name || 'anonymous'}()`;
  }
  if (value instanceof Error) {
    const head = `${value.name}: ${value.message}`;
    return value.stack && value.stack.includes(value.message) ? value.stack : `${head}${value.stack ? `\n${value.stack}` : ''}`;
  }
  try {
    const name = (value as any).constructor?.name ?? 'Object';
    // A typed array is summarised, never keyed: Object.keys on one makes a string per element.
    if (ArrayBuffer.isView(value)) return `${name}(${(value as any).length ?? (value as ArrayBufferView).byteLength})`;
    if (Array.isArray(value)) return `Array(${value.length})`;
    return `${name} ${Object.keys(value as object).slice(0, 12).join(' ')}`.trim();
  } catch {
    return '[object]';
  }
}

export function encodeLogEntry(entry: { id: string; method: RemoteLogEntry['method']; data: unknown[]; scope: string; timestamp: number; flushKey?: string; source?: RemoteLogEntry['source'] }): RemoteLogEntry {
  const source = entry.source;
  return {
    id: entry.id,
    method: entry.method,
    data: (entry.data ?? []).map(encodeLogValue),
    scope: entry.scope,
    timestamp: entry.timestamp,
    ...(entry.flushKey !== undefined ? { flushKey: entry.flushKey } : {}),
    ...(source && typeof source.url === 'string' && Number.isFinite(source.line)
      ? { source: { url: source.url, line: source.line, ...(Number.isFinite(source.column) ? { column: source.column } : {}) } }
      : {}),
  };
}
