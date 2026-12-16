// The page around a running application: its start-up screen and the boot failure that covers it. Its own module so the
// published player's entry (index.tsx) can show progress and errors before it loads the engine.
//
// The start-up screen is #cleo-loading, which the page opens with (Publish wrote it: src/core/screens/cleoPage.ts).
// Until the engine has loaded, progress goes straight to that element; then boot.tsx opens the application's loading
// screen over it (LoadingScreen: Cleo's, restyled, or the application's own) and hands it here, and progress goes
// there.

/** One weighted progress for the whole start-up: each phase's share of the bar. */
export const BOOT_PHASES = {
  /** game.bin's header, and the engine's code (a host without Range requests downloads all of game.bin here). */
  download: [0, 0.25],
  /** The graphics device, the shaders and the physics library (engine.initialize). */
  device: [0.25, 0.55],
  textures: [0.55, 0.75],
  /** The first scene: built, its shaders prepared (startScene's stages). */
  scene: [0.75, 0.95],
  starting: [0.95, 1],
} as const;

export type BootPhase = keyof typeof BOOT_PHASES;

/** Where `local` (0..1 through `phase`) is on the whole bar. */
export function bootFraction(phase: BootPhase, local: number): number {
  const [from, to] = BOOT_PHASES[phase];
  const t = Math.min(1, Math.max(0, Number.isFinite(local) ? local : 0));
  return from + (to - from) * t;
}

/** The start-up screen as the engine drives it (LoadingScreenView), once boot.tsx has opened it. */
interface StartupView {
  update(fraction: number, stage: string): void;
  close(): void | Promise<void>;
}

let view: StartupView | null = null;
let shown = 0;

/** Cover the page with a boot failure. Logger-independent: a published application has no Logger by then. */
export function showError(err: unknown): void {
  const pre = document.createElement('pre');
  pre.id = 'cleo-error';
  pre.textContent = 'Failed to start application:\n\n' + ((err as any)?.stack || String(err));
  document.body.appendChild(pre);
  void view?.close();
  view = null;
  document.getElementById('cleo-loading')?.remove();
}

/** From now on, start-up progress drives `next` (the application's loading screen, opened over the page's). */
export function setStartupView(next: StartupView | null): void {
  view = next;
  if (view && shown > 0) view.update(shown, '');
}

/** The page's own screen, before the engine has taken it over: its stage line, percentage and progress. */
function pageScreen(fraction: number, text: string | undefined): void {
  const el = document.getElementById('cleo-loading');
  if (!el) return;
  el.style.setProperty('--cleo-progress', `${(fraction * 100).toFixed(1)}%`);
  const stage = el.querySelector('.cleo-screen-stage');
  if (stage && text) stage.textContent = text;
  const percent = el.querySelector('.cleo-screen-percent');
  if (percent && fraction > 0) percent.textContent = `${Math.round(fraction * 100)}%`;
}

/** Start-up progress: `local` (0..1) through `phase`, and what is happening. Never goes backwards. */
export function setBootProgress(phase: BootPhase, local: number, text?: string): void {
  shown = Math.max(shown, bootFraction(phase, local));
  if (view) view.update(shown, text ?? '');
  else pageScreen(shown, text);
}

/** The start-up screen's line of text, the progress kept. */
export function setLoadingText(text: string): void {
  if (view) view.update(shown, text);
  else pageScreen(shown, text);
}

// Lift the start-up screen once frames are actually flowing. The first frames of a first launch compile every
// shader the scene needs, each one a long stall, so "a frame ran" is not enough: wait for a run of quick frames.
// Counting starts after startScene's deferred scene.start (100 ms), which spawns more to compile. A machine too
// slow to ever manage that still gets the application after a frame cap.
export function hideLoadingWhenSmooth(): void {
  // When the first frame after boot finished: how long the window waited, shader builds included.
  requestAnimationFrame(() => { (window as any).CLEO_FIRST_FRAME_MS = performance.now(); });
  const el = document.getElementById('cleo-loading');
  if (!view && !el) return;
  const from = performance.now() + 300;
  let last = performance.now(), smooth = 0, frames = 0;
  const tick = (now: number) => {
    smooth = now >= from && now - last < 100 ? smooth + 1 : 0;
    last = now;
    if (smooth >= 10 || ++frames >= 240) {
      if (view) {
        view.update(1, '');
        void view.close();
        view = null;
      } else if (el) {
        el.classList.add('cleo-screen-done');
        setTimeout(() => el.remove(), 500);
      }
      return;
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
