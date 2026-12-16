// Play in window: the Studio side of an application running in a window — and a renderer process — of its own.
//
// The application page is play.html (src/player/session.tsx). On Play the window opens AT ONCE, inside the click's
// user activation (a popup opened after a multi-second build would be blocked), and shows its loading
// screen while Studio builds the application the way Publish does, packs it in the project worker and leaves
// it in the play-session store. The window boots from there; the two talk over the play channel.
//
// Studio never enters play mode for this: it stays editable, its Console stays up (the application's log rows
// arrive in it), and a change reaches the application on Restart, which rebuilds while the old application keeps
// running and then reloads the window.
//
// Whether the window is still there is decided WITHOUT the application's JavaScript running: an application stopped at
// a breakpoint must look paused, not closed. Web Locks (protocol.ts) and, on the desktop, the main process's
// own window events do that; the application's goodbye message is only a hint.
//
// Everything platform-specific comes in through `WindowPlayEnv`, so the session logic is testable.

import type { LogEntry } from 'cleo';
import {
  type GameState, type PlayMessage, type EditorCommand, type GameEvent, type RemoteLogEntry, type ChangedScript,
  type LiveEdit,
  isMessageFor,
} from './protocol';

/** What the application says to Studio's Application tree (liveGame.ts). */
export type LiveEvent = Extract<GameEvent, { type: 'live-tree' | 'live-node' }>;

export type WindowPlayStatus = 'idle' | 'building' | 'starting' | 'running' | 'paused' | 'failed';

export interface WindowPlaySnapshot {
  status: WindowPlayStatus;
  /** A session exists: from Play until Stop or the window closing (a failed one stays until dismissed). */
  active: boolean;
  sessionId: string | null;
  /** The running scene's name, once the application reported one. */
  scene?: string;
  /** A Restart's rebuild is in progress while the previous application keeps running. */
  rebuilding: boolean;
  /** Why the session failed. */
  error?: string;
}

export interface WindowSize { width: number; height: number; title: string }

/** Builds the application data (EngineContext.buildWindowPlayData). */
export type BuildGame = () => Promise<any>;

/**
 * The script debugger's part in a session (scriptDebugger/debugSession.ts). It drives the application window over
 * the DevTools protocol from outside, so it needs to know when a session starts, builds, boots and ends;
 * and while it holds the application stopped at a breakpoint it must hold back the commands that would be lost
 * (a page stopped in the debugger drops the channel's messages).
 */
export interface WindowPlayDebugHooks {
  /** A session's window is opening. */
  started(sessionId: string): void;
  /** A build finished: what is about to be packed is Studio's state as of now. */
  built(sessionId: string): void;
  /** Resolves when the application may boot (the debugger is attached, its breakpoints are in); capped by the hook. */
  ready(sessionId: string): Promise<void>;
  /** An application page said hello: a first load, or the reload after Restart. */
  hello(sessionId: string): void;
  /** Run `send` once the application can hear it. `reloads`: the command reloads the page (Restart). */
  whenRunning(send: () => void, reloads: boolean): void;
  ended(sessionId: string): void;
}

export interface WindowPlayEnv {
  newSessionId(): string;
  /** Open the play channel; `onMessage` gets every message on it, ours or not. */
  openChannel(onMessage: (message: unknown) => void): { post(message: PlayMessage): void; close(): void };
  /**
   * Open the application window for `sessionId`. MUST start synchronously: on the web it calls `window.open`,
   * which needs the click's user activation. Returns false when it cannot open one at all.
   */
  openWindow(sessionId: string, size: WindowSize): boolean;
  closeWindow(sessionId: string): void;
  focusWindow(sessionId: string): void;
  /** Whether a blocked popup is possible here (the web), and so worth watching for. */
  readonly popupsCanBeBlocked: boolean;
  /** Pack `data` and store it under `sessionId`; resolves with its size in bytes. */
  pack(data: any, sessionId: string): Promise<number>;
  dropSession(sessionId: string): Promise<void>;
  /** Hold the owner lock until the returned release is called. Null without Web Locks. */
  holdOwnerLock(sessionId: string): (() => void) | null;
  /** Call `gone` once the application page holding the session's lock is gone. False without Web Locks. */
  watchGameLock(sessionId: string, gone: () => void): boolean;
  /** Platform window events (the desktop shell), or null. */
  onWindowEvent(cb: (sessionId: string, event: 'closed' | 'crashed', detail?: string) => void): (() => void) | null;
  emitLog(kind: 'add' | 'update', entry: LogEntry): void;
  notify(tone: 'info' | 'warning' | 'error', message: string): void;
  /** A line for Studio's Console only (no toast): how long the build took, and so on. */
  log(message: string): void;
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  /** The script debugger, where there is one (the desktop app). */
  debug?: WindowPlayDebugHooks;
}

/**
 * How long a page that let go of its lock has to say hello again before the window counts as closed. Long,
 * because a reload of play.html from the dev server re-requests the whole engine module graph. A page that
 * said a goodbye that was NOT a reload (the window closing) gets the short one.
 */
export const RELOAD_GRACE_MS = 10000;
export const CLOSE_GRACE_MS = 1500;
/** On the web: no hello this long after opening means the browser blocked the popup. */
export const HELLO_TIMEOUT_MS = 15000;

interface Session {
  id: string;
  channel: { post(message: PlayMessage): void; close(): void };
  releaseOwner: (() => void) | null;
  /** The bytes for the current build are stored; a page that says hello can boot. */
  packed: boolean;
  heard: boolean;
  helloTimer: unknown;
  goneTimer: unknown;
  /** Bumped per hello, so only the newest lock watch counts. */
  watch: number;
  /** A build (first or Restart) is running. */
  building: boolean;
  /** Restart pressed again during a build: build once more when this one ends. */
  rebuildAgain: boolean;
  /** The last goodbye said the window is closing (not reloading). */
  closing: boolean;
}

const IDLE: WindowPlaySnapshot = { status: 'idle', active: false, sessionId: null, rebuilding: false };

export class WindowPlayController {
  private session: Session | null = null;
  private snapshot: WindowPlaySnapshot = IDLE;
  private readonly listeners = new Set<() => void>();
  private build: BuildGame | null = null;
  private readonly offWindowEvents: (() => void) | null;
  /** What Studio's Application tree watches: kept across sessions and restarts, and told to every new application page. */
  private live: { watch: boolean; inspect: string | null } = { watch: false, inspect: null };
  private readonly liveListeners = new Set<(event: LiveEvent) => void>();
  /** Screenshots asked of the application, by request id. */
  private readonly captures = new Map<number, (event: Extract<GameEvent, { type: 'capture-result' }>) => void>();
  private nextCapture = 1;

  constructor(private readonly env: WindowPlayEnv) {
    this.offWindowEvents = env.onWindowEvent((sessionId, event, detail) => {
      if (this.session?.id !== sessionId) return;
      if (event === 'closed') this.end();
      else this.fail(`The application window's process stopped (${detail ?? 'crashed'}).`);
    });
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  getSnapshot = (): WindowPlaySnapshot => this.snapshot;

  private set(patch: Partial<WindowPlaySnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const listener of this.listeners) listener();
  }

  private send(command: EditorCommand): void {
    const s = this.session;
    if (s) s.channel.post({ to: 'game', session: s.id, ...command } as PlayMessage);
  }

  /**
   * Play in window. Opens the window first (synchronously — call straight from the click), then builds.
   * With a session already running, brings its window forward instead.
   */
  start(build: BuildGame, size: WindowSize): void {
    if (this.session) {
      this.env.focusWindow(this.session.id);
      this.send({ type: 'focus' });
      return;
    }
    this.build = build;
    const id = this.env.newSessionId();
    const session: Session = {
      id, channel: this.env.openChannel(m => this.onMessage(m)),
      releaseOwner: null, packed: false, heard: false, helloTimer: null, goneTimer: null,
      watch: 0, building: false, rebuildAgain: false, closing: false,
    };
    this.session = session;
    // Before the window exists, so the owner lock is first in the queue the application page joins.
    session.releaseOwner = this.env.holdOwnerLock(id);
    if (!this.env.openWindow(id, size)) {
      this.fail('The application window could not be opened.');
      return;
    }
    this.env.debug?.started(id);
    if (this.env.popupsCanBeBlocked) {
      session.helloTimer = this.env.setTimeout(() => {
        if (this.session === session && !session.heard)
          this.fail('The browser blocked the application window. Allow pop-ups for this site, then press Play again.');
      }, HELLO_TIMEOUT_MS);
    }
    this.snapshot = { status: 'building', active: true, sessionId: id, rebuilding: false };
    this.set({});
    void this.runBuild(session, false);
  }

  /** Rebuild from Studio's current state and reload the window. The old application runs until then. */
  restart(build?: BuildGame): void {
    const session = this.session;
    if (!session) return;
    if (build) this.build = build;
    if (session.building) { session.rebuildAgain = true; return; }
    void this.runBuild(session, true);
  }

  pause(): void { this.command({ type: 'pause' }); }
  resume(): void { this.command({ type: 'resume' }); }

  /** Scripts saved in Studio: the running application puts them on its nodes at once (hot reload). */
  reloadScripts(scripts: ChangedScript[]): void {
    if (this.session && scripts.length) this.command({ type: 'scripts', scripts });
  }

  /** Studio's Game tree: have the game send its tree while `watch`, and node `inspect`'s detail. */
  watchLive(watch: boolean, inspect: string | null): void {
    this.live = { watch, inspect: watch ? inspect : null };
    if (this.session) this.command({ type: 'live-watch', ...this.live });
  }

  /** Change a node of the running application (the Application tree's inspector). */
  editLive(id: string, edit: LiveEdit): void {
    if (this.session) this.command({ type: 'live-edit', id, edit });
  }

  /** Hear what the application says to the Application tree. */
  onLive(listener: (event: LiveEvent) => void): () => void {
    this.liveListeners.add(listener);
    return () => { this.liveListeners.delete(listener); };
  }

  /** Ask the application for its state again: after the debugger let it go, whatever it said meanwhile was lost. */
  ping(): void { this.send({ type: 'ping' }); }

  /**
   * A screenshot of the application in its window (the agent's capture), its UI included. Rejects when no application
   * runs in a window, or it does not answer in time (an application stopped at a breakpoint renders nothing).
   */
  capture(maxSize: number, format: 'jpeg' | 'png'): Promise<{ data: string; mimeType: string; width: number; height: number }> {
    if (!this.session) return Promise.reject(new Error('No application is running in a window.'))
    const reqId = this.nextCapture++
    return new Promise((resolve, reject) => {
      const timer = this.env.setTimeout(() => {
        this.captures.delete(reqId)
        reject(new Error('The application window did not answer within 10 s (an application paused at a breakpoint, or a minimised window, draws nothing).'))
      }, 10_000)
      this.captures.set(reqId, event => {
        this.env.clearTimeout(timer)
        if (event.error || !event.data) reject(new Error(event.error ?? 'The application window sent no image.'))
        else resolve({ data: event.data, mimeType: event.mimeType ?? 'image/jpeg', width: event.width ?? 0, height: event.height ?? 0 })
      })
      this.send({ type: 'capture', reqId, maxSize, format })
    })
  }

  /** A command the application must hear: held while the debugger has it stopped (see WindowPlayDebugHooks). */
  private command(command: EditorCommand, reloads = false): void {
    const debug = this.env.debug;
    if (debug) debug.whenRunning(() => this.send(command), reloads);
    else this.send(command);
  }

  /** End the session: the window closes and its bytes are dropped. */
  stop(): void {
    const session = this.session;
    if (!session) { if (this.snapshot.status === 'failed') this.set(IDLE); return; }
    this.send({ type: 'stop' });
    this.env.closeWindow(session.id);
    this.end();
  }

  /** The Studio page is going away: take the application window with it. */
  stopForUnload(): void {
    if (this.session) this.stop();
  }

  dispose(): void {
    this.stopForUnload();
    this.offWindowEvents?.();
    this.listeners.clear();
  }

  private async runBuild(session: Session, restart: boolean): Promise<void> {
    const build = this.build;
    if (!build) return;
    session.building = true;
    if (restart) this.set({ rebuilding: true });
    try {
      do {
        session.rebuildAgain = false;
        const t0 = this.env.now();
        const data = await build();
        if (this.session !== session) return;
        this.env.debug?.built(session.id);
        const t1 = this.env.now();
        const bytes = await this.env.pack(data, session.id);
        if (this.session !== session) return;
        // Where a slow start goes: the build (every scene, the textures they use) or the pack.
        this.env.log(`Built the application in ${Math.round(t1 - t0)} ms, packed ${(bytes / 1048576).toFixed(1)} MB in ${Math.round(this.env.now() - t1)} ms`);
      } while (session.rebuildAgain);
      // A first boot waits for the debugger to be in, so a breakpoint in onStart is there when it runs.
      if (!restart && this.env.debug) {
        await this.env.debug.ready(session.id);
        if (this.session !== session) return;
      }
      session.packed = true;
      if (restart) {
        this.set({ rebuilding: false, status: 'starting' });
        this.command({ type: 'restart' }, true);
      } else {
        if (this.snapshot.status === 'building') this.set({ status: 'starting' });
        this.send({ type: 'data-ready' });
      }
    } catch (e: any) {
      if (this.session !== session) return;
      const message = `The application could not be built: ${e?.message ?? e}`;
      // A failed Restart keeps the application that was running; a failed first build has nothing to keep.
      if (restart) { this.set({ rebuilding: false }); this.env.notify('error', message); }
      else this.fail(message);
    } finally {
      session.building = false;
    }
  }

  private onMessage(message: unknown): void {
    const session = this.session;
    if (!session || !isMessageFor(message, 'editor', session.id)) return;
    switch (message.type) {
      case 'hello':
        session.heard = true;
        session.closing = false;
        if (session.helloTimer !== null) { this.env.clearTimeout(session.helloTimer); session.helloTimer = null; }
        if (session.goneTimer !== null) { this.env.clearTimeout(session.goneTimer); session.goneTimer = null; }
        this.watch(session);
        this.env.debug?.hello(session.id);
        // A page that came up after `data-ready` went out (or a reload) still finds the bytes itself; this
        // is the belt to that brace.
        if (session.packed) this.send({ type: 'data-ready' });
        // A new page (the first, or the one after Restart) knows nothing of what the Application tree watches.
        if (this.live.watch) this.send({ type: 'live-watch', ...this.live });
        this.applyState(message.state);
        break;
      case 'state':
      case 'pong':
        this.applyState(message.state);
        break;
      case 'log':
        for (const op of message.ops) {
          // The application's own Clear stays in the game: it must not wipe Studio's rows.
          if (op.op === 'clear') continue;
          this.env.emitLog(op.op, this.localEntry(session.id, op.entry));
        }
        break;
      case 'failed':
        this.fail(`The application failed to start: ${message.message}`);
        break;
      case 'live-tree':
      case 'live-node':
        for (const listener of this.liveListeners) listener(message);
        break;
      case 'capture-result': {
        const done = this.captures.get(message.reqId);
        this.captures.delete(message.reqId);
        done?.(message);
        break;
      }
      case 'bye':
        // Only a hint: the lock (or the desktop shell) decides. A goodbye that is not a reload shortens the
        // wait, and without Web Locks it is all there is to go on.
        if (!message.reloading) { session.closing = true; this.startGrace(session); }
        break;
    }
  }

  private applyState(state: GameState): void {
    const status: WindowPlayStatus | null =
      state.phase === 'running' ? 'running'
      : state.phase === 'paused' ? 'paused'
      : state.phase === 'booting' ? 'starting'
      : null;
    if (this.snapshot.status === 'failed') return;
    this.set({ ...(status ? { status } : {}), ...(state.scene ? { scene: state.scene } : {}) });
  }

  private watch(session: Session): void {
    const token = ++session.watch;
    this.env.watchGameLock(session.id, () => {
      if (this.session === session && session.watch === token) this.startGrace(session);
    });
  }

  private startGrace(session: Session): void {
    // A goodbye after the lock already started the long wait cuts it short.
    if (session.goneTimer !== null) {
      if (!session.closing) return;
      this.env.clearTimeout(session.goneTimer);
    }
    session.goneTimer = this.env.setTimeout(() => {
      session.goneTimer = null;
      if (this.session === session) this.end();
    }, session.closing ? CLOSE_GRACE_MS : RELOAD_GRACE_MS);
  }

  /** A row from the application, with an id and flush key of its own and a scope that says where it came from. */
  private localEntry(sessionId: string, entry: RemoteLogEntry): LogEntry {
    return {
      id: `game:${sessionId}:${entry.id}`,
      method: entry.method,
      data: entry.data as any[],
      scope: `Game/${entry.scope}`,
      timestamp: entry.timestamp,
      ...(entry.flushKey !== undefined ? { flushKey: `game:${sessionId}:${entry.flushKey}` } : {}),
      ...(entry.source ? { source: entry.source } : {}),
    };
  }

  private fail(message: string): void {
    const session = this.session;
    this.env.notify('error', message);
    if (session) {
      this.send({ type: 'stop' });
      this.env.closeWindow(session.id);
      this.teardown(session);
    }
    this.snapshot = { status: 'failed', active: false, sessionId: null, rebuilding: false, error: message };
    this.set({});
  }

  /** The session is over (Stop, or the window went away). */
  private end(): void {
    const session = this.session;
    if (!session) return;
    this.teardown(session);
    this.snapshot = IDLE;
    this.set({});
  }

  private teardown(session: Session): void {
    this.env.debug?.ended(session.id);
    if (session.helloTimer !== null) this.env.clearTimeout(session.helloTimer);
    if (session.goneTimer !== null) this.env.clearTimeout(session.goneTimer);
    session.releaseOwner?.();
    session.channel.close();
    void this.env.dropSession(session.id).catch(() => {});
    if (this.session === session) this.session = null;
  }
}
