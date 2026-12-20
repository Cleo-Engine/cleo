// cleo-embed.js: what a web page uses to embed a published Cleo game and drive it (protocol.ts).
//
//   import { CleoPlayer } from './game/cleo-embed.js'
//   const player = await CleoPlayer.mount(document.querySelector('#twin'), { src: './game/index.html' })
//   player.onPick(hit => console.log(hit?.node.path))
//   await player.set('Building/Pump 3', 'visible', false)
//   player.emit('Highlight', { id: 'P-3' })
//
// No dependencies, no engine: it only creates the frame and speaks the protocol. Built by vite.embed.config.ts into
// public/player/cleo-embed.js, which Publish copies beside an application published with
// Options ▸ Project ▸ Publishing ▸ Embedding on.

import {
  EMBED_PROTOCOL, isGameMessage,
  type CameraState, type CaptureResult, type ElementInfo, type ElementSelector, type EmbedPermission, type EmbedRequest,
  type GameMessage, type NodeInfo, type NodeSelector, type Notice, type PickHit, type ReadyInfo, type Vec3,
} from './protocol';

export type { CameraState, CaptureResult, ElementInfo, ElementSelector, EmbedPermission, NodeInfo, NodeSelector, PickHit, ReadyInfo, Vec3 };

export interface MountOptions {
  /** The application's page: the index.html Publish wrote, by URL. */
  src: string;
  /** How long to wait for the application to load and answer, in milliseconds. Default 120000. */
  timeoutMs?: number;
  /** The frame's title, for screen readers. Default "Cleo game". */
  title?: string;
  /** The frame's `allow` list. Default fullscreen, autoplay, gamepad and XR. */
  allow?: string;
}

export interface ConnectOptions {
  /** How long to wait for the application to answer, in milliseconds. Default 120000. */
  timeoutMs?: number;
  /** The application's origin, when it cannot be read off the frame's `src`. */
  origin?: string;
}

type Listener<T> = (value: T) => void;

const DEFAULT_TIMEOUT = 120_000;
const HELLO_EVERY_MS = 400;

/** An application in a frame of this page, and everything the page may ask of it. */
export class CleoPlayer {
  /** What the application said when it answered: its scenes, the running one, the protocol, what the page may do. */
  readonly info: ReadyInfo;

  private _nextId = 1;
  private readonly _pending = new Map<number, { resolve(v: unknown): void; reject(e: Error): void }>();
  private readonly _events = new Map<string, Set<Listener<unknown>>>();
  private readonly _picks = new Set<Listener<PickHit | null>>();
  private readonly _hovers = new Set<Listener<PickHit | null>>();
  private readonly _scenes = new Set<Listener<string>>();
  private _watching = { click: false, hover: false };
  private _destroyed = false;

  private constructor(
    /** The frame the application runs in. */
    readonly frame: HTMLIFrameElement,
    private readonly _origin: string,
    info: ReadyInfo,
    private readonly _ownsFrame: boolean,
  ) {
    this.info = info;
    window.addEventListener('message', this._onMessage);
  }

  /** Create a frame for the application inside `container`, load it, and resolve once the application answers. */
  static async mount(container: HTMLElement, options: MountOptions): Promise<CleoPlayer> {
    const frame = document.createElement('iframe');
    frame.src = options.src;
    frame.title = options.title ?? 'Cleo game';
    frame.allow = options.allow ?? 'fullscreen; autoplay; gamepad; xr-spatial-tracking';
    frame.style.cssText = 'display:block;width:100%;height:100%;border:0';
    container.appendChild(frame);
    try {
      return await CleoPlayer._handshake(frame, originOf(options.src), options.timeoutMs ?? DEFAULT_TIMEOUT, true);
    } catch (err) {
      frame.remove();
      throw err;
    }
  }

  /** Drive an application already in `frame` (a frame the page made itself). */
  static connect(frame: HTMLIFrameElement, options: ConnectOptions = {}): Promise<CleoPlayer> {
    return CleoPlayer._handshake(frame, options.origin ?? originOf(frame.src), options.timeoutMs ?? DEFAULT_TIMEOUT, false);
  }

  private static _handshake(frame: HTMLIFrameElement, origin: string, timeoutMs: number, owns: boolean): Promise<CleoPlayer> {
    return new Promise((resolve, reject) => {
      const target = origin === 'null' ? '*' : origin;
      const hello = () => frame.contentWindow?.postMessage({ cleo: EMBED_PROTOCOL, type: 'hello', protocol: EMBED_PROTOCOL }, target);
      const finish = () => { window.clearInterval(ticker); window.clearTimeout(timer); window.removeEventListener('message', onMessage); };
      const onMessage = (event: MessageEvent) => {
        if (event.source !== frame.contentWindow || !isGameMessage(event.data)) return;
        if (origin !== 'null' && event.origin !== origin) return;
        const message = event.data;
        if (message.type === 'ready') {
          finish();
          const { cleo: _c, type: _t, ...info } = message;
          resolve(new CleoPlayer(frame, origin, info, owns));
        } else if (message.type === 'refused') {
          finish();
          reject(new Error(message.reason));
        }
      };
      window.addEventListener('message', onMessage);
      // The application answers only once it has booted; until then hello goes unheard, so it is said again.
      const ticker = window.setInterval(hello, HELLO_EVERY_MS);
      const timer = window.setTimeout(() => {
        finish();
        reject(new Error(`The application did not answer within ${Math.round(timeoutMs / 1000)} s. Was it published with Options ▸ Project ▸ Publishing ▸ Embedding on?`));
      }, timeoutMs);
      hello();
    });
  }

  // ---- Scenes ----------------------------------------------------------------------------------------

  /** Every scene the application ships. */
  scenes(): Promise<string[]> { return this._ask({ type: 'scene.list' }) as Promise<string[]>; }
  /** The running scene's name. */
  scene(): Promise<string> { return this._ask({ type: 'scene.current' }) as Promise<string>; }
  /** Switch to scene `name`; resolves once it runs. */
  loadScene(name: string, options: { loadingScreen?: boolean } = {}): Promise<string> {
    return this._ask({ type: 'scene.load', name, ...options }) as Promise<string>;
  }
  /** Build scene `name` ahead, so a later loadScene enters it at once. */
  preloadScene(name: string): Promise<boolean> { return this._ask({ type: 'scene.preload', name }) as Promise<boolean>; }

  // ---- Nodes -----------------------------------------------------------------------------------------

  /** The nodes `select` names: a path, `{ id }`, `{ path }`, `{ name }` or `{ group }`. */
  find(select: NodeSelector, limit?: number): Promise<NodeInfo[]> {
    return this._ask({ type: 'node.find', select, ...(limit ? { limit } : {}) }) as Promise<NodeInfo[]>;
  }
  /** Read properties of one node by dotted path (`position`, `light.intensity`, `variables.temp.value`). */
  get(node: NodeSelector, ...paths: string[]): Promise<Record<string, unknown>> {
    return this._ask({ type: 'node.get', node, paths }) as Promise<Record<string, unknown>>;
  }
  /** Write one property of one node by dotted path. */
  set(node: NodeSelector, path: string, value: unknown): Promise<true> {
    return this._ask({ type: 'node.set', node, path, value }) as Promise<true>;
  }
  /** Show or hide a node and everything under it. */
  setVisible(node: NodeSelector, visible: boolean): Promise<true> {
    return this._ask({ type: 'node.setVisible', node, visible }) as Promise<true>;
  }

  // ---- Camera ----------------------------------------------------------------------------------------

  readonly camera = {
    /** Where the active camera is and where it looks. */
    get: (): Promise<CameraState> => this._ask({ type: 'camera.get' }) as Promise<CameraState>,
    /** Put the active camera at `position`, looking at `target` (either may be left out). */
    set: (to: { position?: Vec3; target?: Vec3 }): Promise<CameraState> => this._ask({ type: 'camera.set', ...to }) as Promise<CameraState>,
    /** Glide the active camera to `position`, looking at `target`, over `seconds` (default 1). */
    flyTo: (to: { position: Vec3; target: Vec3; seconds?: number }): Promise<CameraState> =>
      this._ask({ type: 'camera.flyTo', ...to }) as Promise<CameraState>,
    /** Look through another camera node. */
    use: (node: NodeSelector): Promise<CameraState> => this._ask({ type: 'camera.use', node }) as Promise<CameraState>,
  };

  // ---- Picking ---------------------------------------------------------------------------------------

  /** What is under (`x`, `y`), in CSS pixels from the frame's top left. */
  pick(x: number, y: number): Promise<PickHit | null> { return this._ask({ type: 'pick', x, y }) as Promise<PickHit | null>; }

  /** Called with what a click on the application hit (null for nothing). Returns the function that stops it. */
  onPick(fn: Listener<PickHit | null>): () => void { return this._watch(this._picks, fn); }

  /** Called whenever what is under the pointer changes (null when nothing is). Returns the function that stops it. */
  onHover(fn: Listener<PickHit | null>): () => void { return this._watch(this._hovers, fn); }

  // ---- Events ----------------------------------------------------------------------------------------

  /** Send `name` to the application's scripts: they hear it as `page:<name>` (`@onEvent('page:Highlight')`). */
  emit(name: string, payload?: unknown): Promise<true> {
    return this._ask({ type: 'events.emit', name, payload: payload ?? null }) as Promise<true>;
  }

  /** Called when a script sends `page:<name>` (`Events.emit('page:Alarm', payload)`). Returns the function that stops it. */
  on(name: string, fn: Listener<unknown>): () => void {
    let set = this._events.get(name);
    if (!set) this._events.set(name, set = new Set());
    set.add(fn);
    return () => { set!.delete(fn); };
  }

  /** Called with the scene's name each time one starts. Returns the function that stops it. */
  onSceneChange(fn: Listener<string>): () => void {
    this._scenes.add(fn);
    return () => { this._scenes.delete(fn); };
  }

  // ---- The application clock, the view, data ----------------------------------------------------------------

  pause(): Promise<true> { return this._ask({ type: 'game.pause' }) as Promise<true>; }
  resume(): Promise<true> { return this._ask({ type: 'game.resume' }) as Promise<true>; }
  /** Scale the application's clock: 0.5 is half speed, 0 stops it. */
  setTimeScale(value: number): Promise<number> { return this._ask({ type: 'game.timeScale', value }) as Promise<number>; }

  /** An image of the view, base64 `data` of `mimeType`. */
  capture(options: { maxSize?: number; format?: 'png' | 'jpeg' } = {}): Promise<CaptureResult> {
    return this._ask({ type: 'capture', ...options }) as Promise<CaptureResult>;
  }

  /** The parts of an Element Model (a building or plant imported from IFC), by GlobalId, name or index. */
  readonly elements = {
    /** Elements whose name or type holds `text`, or whose GlobalId is it ('' for all), at most `limit` (100). */
    find: (model: NodeSelector, text = '', limit?: number): Promise<ElementInfo[]> =>
      this._ask({ type: 'elements.find', node: model, text, ...(limit ? { limit } : {}) }) as Promise<ElementInfo[]>,
    /** One element's property sets (`{ Pset_WallCommon: { FireRating: 'EI60' } }`). */
    properties: (model: NodeSelector, element: string | number): Promise<{ element: ElementInfo; properties: Record<string, Record<string, unknown>> | null }> =>
      this._ask({ type: 'elements.properties', node: model, element }) as Promise<{ element: ElementInfo; properties: Record<string, Record<string, unknown>> | null }>,
    /** Colour elements ([r, g, b] in 0..1, or null for their own colour). */
    color: (model: NodeSelector, elements: ElementSelector, color: Vec3 | null): Promise<number> =>
      this._ask({ type: 'elements.look', node: model, elements, look: 'color', value: color }) as Promise<number>,
    setVisible: (model: NodeSelector, elements: ElementSelector, visible: boolean): Promise<number> =>
      this._ask({ type: 'elements.look', node: model, elements, look: 'visible', value: visible }) as Promise<number>,
    highlight: (model: NodeSelector, elements: ElementSelector, on = true): Promise<number> =>
      this._ask({ type: 'elements.look', node: model, elements, look: 'highlight', value: on }) as Promise<number>,
    /** Draw elements as ghosts (a faint see-through fill with a thin outline), or solid again. */
    ghost: (model: NodeSelector, elements: ElementSelector, on = true): Promise<number> =>
      this._ask({ type: 'elements.look', node: model, elements, look: 'ghost', value: on }) as Promise<number>,
    /** Show only these elements (null shows them all again). */
    isolate: (model: NodeSelector, elements: ElementSelector | null): Promise<true> =>
      this._ask({ type: 'elements.isolate', node: model, elements }) as Promise<true>,
    /** Every element as imported again. */
    clear: (model: NodeSelector): Promise<true> => this._ask({ type: 'elements.clear', node: model }) as Promise<true>,
  };

  readonly data = {
    /** Hand records to one of the application's data sources whose transport is "Page" (the Live data feature). */
    push: (source: string, records: unknown): Promise<true> => this._ask({ type: 'data.push', source, records }) as Promise<true>,
    /** The token a source signs in with: never published with the application, only handed over by the page. */
    auth: (source: string, token: string): Promise<true> => this._ask({ type: 'data.auth', source, token }) as Promise<true>,
  };

  /** Stop talking to the application; a frame {@link mount} made is removed. */
  destroy(): void {
    if (this._destroyed) return;
    this._destroyed = true;
    window.removeEventListener('message', this._onMessage);
    for (const p of this._pending.values()) p.reject(new Error('The player was destroyed.'));
    this._pending.clear();
    if (this._ownsFrame) this.frame.remove();
  }

  // ---- Inside ----------------------------------------------------------------------------------------

  private _ask(request: EmbedRequest): Promise<unknown> {
    if (this._destroyed) return Promise.reject(new Error('The player was destroyed.'));
    const id = this._nextId++;
    return new Promise((resolve, reject) => {
      this._pending.set(id, { resolve, reject });
      this.frame.contentWindow?.postMessage({ cleo: EMBED_PROTOCOL, type: 'request', id, request }, this._origin === 'null' ? '*' : this._origin);
    });
  }

  private _watch(set: Set<Listener<PickHit | null>>, fn: Listener<PickHit | null>): () => void {
    set.add(fn);
    this._syncWatch();
    return () => { set.delete(fn); this._syncWatch(); };
  }

  /** Ask the application for pick and hover notices only while someone listens. */
  private _syncWatch(): void {
    const click = this._picks.size > 0, hover = this._hovers.size > 0;
    if (click === this._watching.click && hover === this._watching.hover) return;
    this._watching = { click, hover };
    this._ask({ type: 'pick.watch', click, hover }).catch(() => { /* reported through no notices */ });
  }

  private readonly _onMessage = (event: MessageEvent) => {
    if (event.source !== this.frame.contentWindow || !isGameMessage(event.data)) return;
    if (this._origin !== 'null' && event.origin !== this._origin) return;
    const message = event.data as GameMessage;
    switch (message.type) {
      case 'result': {
        const pending = this._pending.get(message.id);
        if (!pending) return;
        this._pending.delete(message.id);
        if (message.ok) pending.resolve(message.value);
        else pending.reject(new Error(message.error));
        return;
      }
      case 'event':
        for (const fn of this._events.get(message.name) ?? []) safely(fn, message.payload);
        return;
      case 'notice':
        this._notice(message.notice);
        return;
    }
  };

  private _notice(notice: Notice): void {
    if (notice.kind === 'pick') for (const fn of this._picks) safely(fn, notice.hit);
    else if (notice.kind === 'hover') for (const fn of this._hovers) safely(fn, notice.hit);
    else if (notice.kind === 'scene') for (const fn of this._scenes) safely(fn, notice.scene);
  }
}

function safely<T>(fn: Listener<T>, value: T): void {
  try { fn(value); } catch (err) { console.error(err); }
}

function originOf(src: string): string {
  try { return new URL(src, location.href).origin; } catch { return location.origin; }
}
