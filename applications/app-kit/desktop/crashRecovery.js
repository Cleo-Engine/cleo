// A Studio or Creator window whose page crashed or hung.
//
// Both apps keep a recovery copy of unsaved work as it is edited (studio features/recovery, creator
// core/useCreatorAsset.tsx), and bring it back when the page loads again. So what is right for a crashed page
// is to load it again: the same project reopens (sessionStorage survives a renderer crash) with the work in it.
// Left alone, the window would stay an empty grey frame.
//
// A page that crashes again and again is not reloaded forever: the third crash inside a minute stops and asks.
// A page that hangs is offered a reload after a while (the reload kills the hung renderer first, which then
// arrives here as a crash like any other).

const LOOP_WINDOW_MS = 60_000;
const LOOP_LIMIT = 3;
/** How long a page stays hung before the window offers to reload it. Long work (a bake, shader builds) can
 *  hold the page for a few seconds legitimately; this is past that. */
const HANG_GRACE_MS = 10_000;

let quitting = false;
let electronDeps = null;
/** Electron's pieces, required on first use so a test can hand in its own. */
function defaultDeps() {
  if (!electronDeps) {
    const { app, dialog } = require('electron');
    app.on('before-quit', () => { quitting = true; });
    electronDeps = { dialog, now: () => Date.now(), setTimeout, clearTimeout, isQuitting: () => quitting };
  }
  return electronDeps;
}

/**
 * Watch `win`'s page. `title` names the app in the messages ("Cleo Studio"). `shouldReload(details)` may
 * veto the reload for a crash something else is already handling (a close waiting for an answer).
 */
function watch(win, title, shouldReload = () => true, deps = defaultDeps()) {
  const { dialog, now: clock, isQuitting } = deps;
  const contents = win.webContents;
  const crashes = [];
  /** A reload the user asked for from the hang box: it ends in a crash that is not one of the page's. */
  let killedOnPurpose = false;
  let hangTimer = null;
  let hangBox = null;

  const closeHangBox = () => {
    if (hangTimer) { deps.clearTimeout(hangTimer); hangTimer = null; }
    if (hangBox) { hangBox.abort(); hangBox = null; }
  };

  const reload = () => {
    if (win.isDestroyed()) return;
    try { contents.reload(); } catch (e) { console.error(`[crash] could not reload ${title}:`, e); }
  };

  contents.on('render-process-gone', (_event, details) => {
    closeHangBox();
    const reason = details && details.reason;
    if (isQuitting() || win.isDestroyed() || reason === 'clean-exit') return;
    console.error(`[crash] ${title}'s page stopped (${reason}, exit code ${details && details.exitCode}).`);
    if (!shouldReload(details)) return;

    const now = clock();
    if (!killedOnPurpose) crashes.push(now);
    killedOnPurpose = false;
    while (crashes.length && now - crashes[0] > LOOP_WINDOW_MS) crashes.shift();
    if (crashes.length < LOOP_LIMIT) { reload(); return; }

    crashes.length = 0;
    void dialog.showMessageBox(win, {
      type: 'error',
      title,
      message: `${title} keeps stopping`,
      detail: 'Its page stopped three times in a minute. Your unsaved work is kept and comes back when it loads again.',
      buttons: ['Try again', 'Close window'],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    }).then(({ response }) => {
      if (win.isDestroyed()) return;
      if (response === 0) reload();
      else win.destroy();
    });
  });

  win.on('unresponsive', () => {
    if (hangTimer || hangBox || isQuitting()) return;
    hangTimer = deps.setTimeout(() => {
      hangTimer = null;
      if (win.isDestroyed()) return;
      const abort = new AbortController();
      hangBox = abort;
      void dialog.showMessageBox(win, {
        type: 'warning',
        title,
        message: `${title} is not responding`,
        detail: 'You can wait for it, or reload it. Reloading keeps your unsaved work: it comes back as it was a few seconds ago.',
        buttons: ['Wait', 'Reload'],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
        signal: abort.signal,
      }).then(({ response }) => {
        if (hangBox !== abort) return; // answered by the page coming back
        hangBox = null;
        if (response !== 1 || win.isDestroyed()) return;
        killedOnPurpose = true;
        try { contents.forcefullyCrashRenderer(); } catch { reload(); }
      }).catch(() => { if (hangBox === abort) hangBox = null; });
    }, HANG_GRACE_MS);
  });
  win.on('responsive', closeHangBox);
  win.on('closed', closeHangBox);
}

module.exports = { watch, LOOP_LIMIT, HANG_GRACE_MS };
