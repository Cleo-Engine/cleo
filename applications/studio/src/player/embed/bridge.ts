// The application's side of embedding (protocol.ts): when a published application runs inside a frame and was published
// with Options ▸ Project ▸ Publishing ▸ Embedding on, the page around it drives it through this bridge.
//
// - Only the parent window is heard, and only from an allowed origin. Every answer goes to the origin that said
//   hello, never to '*'.
// - The `page` event channel joins the two: the page's emit('Reset') arrives as `page:Reset`, and a script's
//   Events.emit('page:Alarm', payload) reaches the page.
// - A player part of its own (vite.player.config.ts PLAYER_FEATURES `embed`): an application without embedding ships
//   none of it.

import { Events, App, InputSystem, dataHubAccess } from 'cleo';
import { encode, grabFrame } from '../../features/agentBridge/capture';
import { PLAYER_CONTRACT } from '../../features/publish/pack';
import type { PlayerHandle } from '../boot';
import { EmbedError, createEmbedCommands, pickAt, wireValue, type EmbedHost } from './commands';
import {
  EMBED_PROTOCOL, isPageMessage, originAllowed, parseEmbedConfig,
  type EmbedConfig, type GameMessage, type Notice, type PageMessage, type PickHit,
} from './protocol';

/** The channel the page and the application's scripts share. */
export const PAGE_CHANNEL = 'page';

/** A click is a press and release this close together, in CSS pixels; anything further is a drag (a camera orbit). */
const CLICK_SLOP = 5;

export interface EmbedBridge {
  /** Tell the page a scene started (bootPlayer's onSceneStarted). */
  sceneStarted(name: string): void;
  stop(): void;
}

export interface EmbedBridgeOptions {
  /** The window the application runs in (tests pass a fake). */
  win?: Window;
  /** What the Live data feature lends the page, when the application has it. */
  data?: EmbedHost['data'];
}

/**
 * Start answering the page, if the application is in a frame and allows it. `rawConfig` is the application's
 * `config.embed`. Returns a bridge that does nothing when the application is not embedded or embedding is off.
 */
export function startEmbedBridge(handle: PlayerHandle, rawConfig: unknown, options: EmbedBridgeOptions = {}): EmbedBridge {
  const win = options.win ?? window;
  const config: EmbedConfig = parseEmbedConfig(rawConfig);
  const idle: EmbedBridge = { sceneStarted() {}, stop() {} };
  if (!config.enabled || win.parent === win) return idle;
  const parent = win.parent;

  /** The origin of the page that said hello: every message goes there and nowhere else. */
  let hostOrigin: string | null = null;
  const refusedOrigins = new Set<string>();
  /**
   * The event the bridge is emitting for the page right now, so it is not sent back to the page that sent it. Only that
   * one: a script that answers it at once (its own Events.emit('page:Pong') inside the handler) still reaches the page.
   */
  let echo: { name: string; payload: unknown } | null = null;

  const send = (message: GameMessage) => {
    if (hostOrigin) parent.postMessage(message, hostOrigin);
  };
  const notify = (notice: Notice) => send({ cleo: EMBED_PROTOCOL, type: 'notice', notice });

  const canvas = () => (InputSystem.instance.canvas as HTMLElement | null) ?? handle.engine.renderer?.canvas ?? null;
  const viewSize = () => {
    const el = canvas();
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 ? { width: rect.width, height: rect.height } : null;
  };

  const picks = createPickWatcher(canvas, viewSize, handle, notify);

  const host: EmbedHost = {
    engine: handle.engine,
    currentSceneName: () => handle.currentSceneName(),
    viewSize,
    async capture(maxSize, format) {
      const frame = await grabFrame(handle.engine.renderer, { maxSize, skipFrames: 1 });
      return encode(frame, format);
    },
    emitEvent(name, payload) {
      const outer = echo;
      echo = { name, payload };
      try { Events.emit(`${PAGE_CHANNEL}:${name}`, payload); }
      finally { echo = outer; }
    },
    watchPicks: (click, hover) => picks.watch(click, hover),
    // The Live data feature's hub, when the application was built with it.
    data: options.data ?? dataHubAccess() ?? undefined,
  };
  const commands = createEmbedCommands(host, config.permissions);

  // A script's page event, to the page.
  const stopEvents = Events.on(`${PAGE_CHANNEL}:*`, (...args: unknown[]) => {
    const name = Events.current?.name;
    if (!name) return;
    const payload = args.length <= 1 ? args[0] : args;
    if (echo && echo.name === name && echo.payload === args[0]) return;
    send({ cleo: EMBED_PROTOCOL, type: 'event', name, payload: wireValue(handle.engine.scene, payload) });
  }, { system: true });

  const answer = async (message: Extract<PageMessage, { type: 'request' }>) => {
    try {
      const value = await commands.run(message.request);
      send({ cleo: EMBED_PROTOCOL, type: 'result', id: message.id, ok: true, value });
    } catch (err) {
      const error = err instanceof EmbedError ? err.message : `The application failed to answer: ${err instanceof Error ? err.message : String(err)}`;
      send({ cleo: EMBED_PROTOCOL, type: 'result', id: message.id, ok: false, error });
    }
  };

  const onMessage = (event: MessageEvent) => {
    if (event.source !== parent || !isPageMessage(event.data)) return;
    if (!originAllowed(event.origin, config.allowedOrigins)) {
      // Said once per origin, to that origin only: enough for whoever embeds it to see why nothing answers.
      if (!refusedOrigins.has(event.origin) && event.origin && event.origin !== 'null') {
        refusedOrigins.add(event.origin);
        parent.postMessage({
          cleo: EMBED_PROTOCOL, type: 'refused',
          reason: `This application does not let ${event.origin} drive it: add the origin in Options ▸ Project ▸ Publishing ▸ Embedding and publish again.`,
        } satisfies GameMessage, event.origin);
      }
      return;
    }
    const message = event.data;
    if (message.type === 'hello') {
      hostOrigin = event.origin;
      send({
        cleo: EMBED_PROTOCOL, type: 'ready', protocol: EMBED_PROTOCOL, contract: PLAYER_CONTRACT,
        scenes: App.sceneNames(), scene: handle.currentSceneName(), permissions: config.permissions,
      });
      return;
    }
    if (event.origin !== hostOrigin) return;
    void answer(message);
  };
  win.addEventListener('message', onMessage);

  return {
    sceneStarted(name) { notify({ kind: 'scene', scene: name }); },
    stop() {
      win.removeEventListener('message', onMessage);
      stopEvents();
      picks.watch(false, false);
      commands.dispose();
    },
  };
}

/** The click and hover notices: listeners on the canvas, on only while the page asks for them. */
function createPickWatcher(
  canvas: () => HTMLElement | null,
  viewSize: () => { width: number; height: number } | null,
  handle: PlayerHandle,
  notify: (notice: Notice) => void,
) {
  let el: HTMLElement | null = null;
  let click = false, hover = false;
  let down: { x: number; y: number } | null = null;
  let hoverFrame = 0;
  let hoverAt: { x: number; y: number } | null = null;
  let lastHoverId: string | null | undefined = undefined;

  const local = (e: PointerEvent) => {
    const rect = el!.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };
  const pick = (x: number, y: number): PickHit | null => {
    const scene = handle.engine.scene;
    try { return scene ? pickAt(scene, x, y, viewSize()) : null; } catch { return null; }
  };

  const onDown = (e: PointerEvent) => { if (e.button === 0) down = local(e); };
  const onUp = (e: PointerEvent) => {
    if (e.button !== 0 || !down) return;
    const at = local(e);
    const moved = Math.hypot(at.x - down.x, at.y - down.y);
    down = null;
    if (moved <= CLICK_SLOP) notify({ kind: 'pick', hit: pick(at.x, at.y), x: at.x, y: at.y });
  };
  const onMove = (e: PointerEvent) => {
    hoverAt = local(e);
    if (hoverFrame) return;
    hoverFrame = requestAnimationFrame(() => {
      hoverFrame = 0;
      if (!hoverAt) return;
      const hit = pick(hoverAt.x, hoverAt.y);
      const id = hit?.node.id ?? null;
      // Only when what is under the pointer changes: a page does not want a message per pixel.
      if (id === lastHoverId) return;
      lastHoverId = id;
      notify({ kind: 'hover', hit, x: hoverAt.x, y: hoverAt.y });
    });
  };
  const onLeave = () => {
    hoverAt = null;
    if (lastHoverId !== null && lastHoverId !== undefined) notify({ kind: 'hover', hit: null, x: -1, y: -1 });
    lastHoverId = null;
  };

  const detach = () => {
    if (!el) return;
    el.removeEventListener('pointerdown', onDown);
    el.removeEventListener('pointerup', onUp);
    el.removeEventListener('pointermove', onMove);
    el.removeEventListener('pointerleave', onLeave);
    if (hoverFrame) cancelAnimationFrame(hoverFrame);
    hoverFrame = 0;
    el = null;
  };

  return {
    watch(nextClick: boolean, nextHover: boolean) {
      click = nextClick; hover = nextHover;
      detach();
      if (!click && !hover) return;
      el = canvas();
      if (!el) return;
      if (click) { el.addEventListener('pointerdown', onDown); el.addEventListener('pointerup', onUp); }
      if (hover) { el.addEventListener('pointermove', onMove); el.addEventListener('pointerleave', onLeave); lastHoverId = undefined; }
    },
  };
}
