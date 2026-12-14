import { describe, it, expect } from 'vitest';
import { EventEmitter } from 'events';
import { join } from 'path';
import { readFileSync } from 'fs';
import { createRequire } from 'module';

/**
 * A crashed or hung Studio/Creator page (applications/app-kit/desktop/crashRecovery.js): it loads again, since
 * both apps bring their unsaved work back on load; a page crashing in a loop stops and asks; a hung page is
 * offered a reload once it has been hung past the grace time.
 */
const DESKTOP = join(__dirname, '..', 'applications', 'app-kit', 'desktop');
const require = createRequire(import.meta.url);
const { watch, LOOP_LIMIT, HANG_GRACE_MS } = require(join(DESKTOP, 'crashRecovery.js'));

function fakeWindow() {
  const win = new EventEmitter() as EventEmitter & Record<string, any>;
  const contents = new EventEmitter() as EventEmitter & Record<string, any>;
  contents.reloads = 0;
  contents.killed = 0;
  contents.reload = () => { contents.reloads++; };
  contents.forcefullyCrashRenderer = () => { contents.killed++; };
  win.webContents = contents;
  win.destroyed = false;
  win.isDestroyed = () => win.destroyed;
  win.destroy = () => { win.destroyed = true; };
  return win;
}

function fakeDeps() {
  let time = 0;
  const timers: { at: number; fn: () => void; id: number }[] = [];
  let nextId = 1;
  const boxes: { options: any; answer: (response: number) => void }[] = [];
  return {
    boxes,
    advance(ms: number) {
      time += ms;
      for (const t of [...timers].sort((a, b) => a.at - b.at)) {
        if (t.at <= time && timers.includes(t)) { timers.splice(timers.indexOf(t), 1); t.fn(); }
      }
    },
    deps: {
      now: () => time,
      isQuitting: () => false,
      setTimeout: (fn: () => void, ms: number) => { const id = nextId++; timers.push({ at: time + ms, fn, id }); return id; },
      clearTimeout: (id: number) => { const i = timers.findIndex(t => t.id === id); if (i >= 0) timers.splice(i, 1); },
      dialog: {
        showMessageBox: (_win: unknown, options: any) => new Promise<{ response: number }>(resolve => {
          boxes.push({ options, answer: response => resolve({ response }) });
        }),
      },
    },
  };
}

const flush = () => new Promise(r => setTimeout(r, 0));

describe('desktop crash recovery', () => {
  it('reloads a crashed page, but not a page that exited cleanly', () => {
    const win = fakeWindow();
    const { deps } = fakeDeps();
    watch(win, 'Cleo Studio', () => true, deps);
    win.webContents.emit('render-process-gone', {}, { reason: 'clean-exit', exitCode: 0 });
    expect(win.webContents.reloads).toBe(0);
    win.webContents.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 1 });
    expect(win.webContents.reloads).toBe(1);
  });

  it('leaves a crash to whoever vetoes the reload', () => {
    const win = fakeWindow();
    const { deps } = fakeDeps();
    watch(win, 'Cleo Studio', () => false, deps);
    win.webContents.emit('render-process-gone', {}, { reason: 'crashed' });
    expect(win.webContents.reloads).toBe(0);
  });

  it('stops reloading a page that keeps crashing and asks, then tries again on request', async () => {
    const win = fakeWindow();
    const f = fakeDeps();
    watch(win, 'Cleo Creator', () => true, f.deps);
    for (let i = 0; i < LOOP_LIMIT; i++) {
      win.webContents.emit('render-process-gone', {}, { reason: 'oom' });
      f.advance(1_000);
    }
    expect(win.webContents.reloads, 'the third crash in a minute is not reloaded').toBe(LOOP_LIMIT - 1);
    expect(f.boxes).toHaveLength(1);
    expect(f.boxes[0].options.message).toContain('Cleo Creator keeps stopping');
    f.boxes[0].answer(0);
    await flush();
    expect(win.webContents.reloads).toBe(LOOP_LIMIT);
  });

  it('forgets crashes older than a minute', () => {
    const win = fakeWindow();
    const f = fakeDeps();
    watch(win, 'Cleo Studio', () => true, f.deps);
    for (let i = 0; i < LOOP_LIMIT + 2; i++) {
      win.webContents.emit('render-process-gone', {}, { reason: 'crashed' });
      f.advance(40_000);
    }
    expect(f.boxes).toHaveLength(0);
    expect(win.webContents.reloads).toBe(LOOP_LIMIT + 2);
  });

  it('offers a reload for a page hung past the grace time, and kills it to reload', async () => {
    const win = fakeWindow();
    const f = fakeDeps();
    watch(win, 'Cleo Studio', () => true, f.deps);
    win.emit('unresponsive');
    f.advance(HANG_GRACE_MS - 1);
    expect(f.boxes).toHaveLength(0);
    f.advance(1);
    expect(f.boxes).toHaveLength(1);
    f.boxes[0].answer(1);
    await flush();
    expect(win.webContents.killed).toBe(1);
    // The kill arrives as a crash; it reloads and does not count towards the loop.
    win.webContents.emit('render-process-gone', {}, { reason: 'killed' });
    expect(win.webContents.reloads).toBe(1);
  });

  it('never asks about a page that came back within the grace time', () => {
    const win = fakeWindow();
    const f = fakeDeps();
    watch(win, 'Cleo Studio', () => true, f.deps);
    win.emit('unresponsive');
    f.advance(3_000);
    win.emit('responsive');
    f.advance(HANG_GRACE_MS);
    expect(f.boxes).toHaveLength(0);
  });

  it('is shipped with the desktop app and watches both windows', () => {
    const pkg = JSON.parse(readFileSync(join(DESKTOP, 'package.json'), 'utf-8'));
    expect(pkg.build.files).toContain('crashRecovery.js');
    const main = readFileSync(join(DESKTOP, 'main.js'), 'utf-8');
    expect(main.match(/crashRecovery\.watch\(/g)?.length).toBe(2);
  });
});
