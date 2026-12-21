const { contextBridge, ipcRenderer } = require('electron');

// Bridge exposed to the Studio renderer. The renderer assembles the application files (index.html + the player's
// modules + app.scripts.js + data.bin) and hands the bytes to the main process, which writes them to a
// user-chosen folder.
contextBridge.exposeInMainWorld('cleoDesktop', {
  publishWeb: (files, options) => ipcRenderer.invoke('publish:web', files, options),
  publishDesktop: (files, options) => ipcRenderer.invoke('publish:desktop', files, options),
  // The pack files go first, one at a time, into a folder of the main process's (publish:web and publish:desktop then
  // move them into place): a large application's packs never cross in one message.
  publishStage: () => ipcRenderer.invoke('publish:stage'),
  publishStagePack: (stage, file, bytes) => ipcRenderer.invoke('publish:stage-pack', stage, file, bytes),

  // A blocked close or reload, handed to Studio so it can ask in its own dialog. `beforeunload` can
  // stop the attempt but not ask about it, and what Chromium does with it here is nothing at all -- the
  // window simply refuses to close. See the unload guard in main.js.
  shell: {
    /**
     * Called when `beforeunload` blocked a close or a reload. The callback MUST answer through
     * `respondToUnload` -- the shell proceeds anyway after a few seconds rather than trapping the
     * window. Returns an unsubscribe; the raw listener never escapes here.
     */
    onConfirmUnload: (cb) => {
      const listener = (_event, action) => cb(action);
      ipcRenderer.on('shell:confirm-unload', listener);
      return () => ipcRenderer.removeListener('shell:confirm-unload', listener);
    },
    respondToUnload: (allow) => ipcRenderer.send('shell:unload-response', !!allow),
    /**
     * Still answering (the question is on screen, or the unsaved work is being kept for the reload): the shell
     * waits a few more seconds before it proceeds on its own. Sent again and again while that lasts.
     */
    holdUnload: () => ipcRenderer.send('shell:unload-hold'),
  },

  // The title bar's buttons, in a window with no OS frame (windowControls.js): the menu bar stands in for it.
  // Only there -- main.js passes the flag to a frameless window, so on macOS, which keeps its frame, this is
  // absent and the menu bar draws no buttons. `onState` reports maximized / fullscreen so the middle button
  // can show Restore; it returns an unsubscribe, and the raw listener never escapes here. `dragStart` /
  // `dragEnd` bracket a press on the bar: in between, the main process moves the window with the cursor.
  // `dragStart` carries when the press happened, so a press reported after the button came up starts nothing.
  window: process.argv.includes('--cleo-frameless') ? {
    dragStart: (pressedAt) => ipcRenderer.invoke('window:drag-start', typeof pressedAt === 'number' ? pressedAt : undefined),
    dragEnd: () => ipcRenderer.invoke('window:drag-end'),
    minimize: () => ipcRenderer.invoke('window:minimize'),
    toggleMaximize: () => ipcRenderer.invoke('window:toggle-maximize'),
    close: () => ipcRenderer.invoke('window:close'),
    getState: () => ipcRenderer.invoke('window:state'),
    onState: (cb) => {
      const listener = (_event, state) => cb(state);
      ipcRenderer.on('window:state-changed', listener);
      return () => ipcRenderer.removeListener('window:state-changed', listener);
    },
  } : undefined,

  // Movie output (the Sequencer's Render Movie): a save dialog and a file written at byte offsets, or a folder of
  // numbered frames. Paths come only from the dialogs in movieFiles.js.
  movie: {
    pickFile: (suggestedName, extension, purpose) => ipcRenderer.invoke('movie:pick-file', suggestedName, extension, purpose),
    pickFolder: () => ipcRenderer.invoke('movie:pick-folder'),
    open: (target, name) => ipcRenderer.invoke('movie:open', target, name),
    write: (handle, position, data) => ipcRenderer.invoke('movie:write', handle, position, data),
    close: (handle, abort) => ipcRenderer.invoke('movie:close', handle, !!abort),
    writeFile: (dir, name, data) => ipcRenderer.invoke('movie:write-file', dir, name, data),
    setBackgroundThrottling: (allowed) => ipcRenderer.invoke('movie:background-throttling', !!allowed),
  },

  // The tokens Studio signs in to asset sources with (Sketchfab's API token), kept encrypted for this computer's
  // user by the main process (sourceTokens.js), never in a project. `set` answers `{ ok, persistent }`: ok false
  // and persistent false where the system keeps no encrypted secrets, and Studio holds the token for the session.
  sourceTokens: {
    get: (id) => ipcRenderer.invoke('source-tokens:get', id),
    set: (id, token) => ipcRenderer.invoke('source-tokens:set', id, token),
    clear: (id) => ipcRenderer.invoke('source-tokens:clear', id),
    persistent: () => ipcRenderer.invoke('source-tokens:persistent'),
  },

  // Fetches for addons from servers a page cannot read (no CORS headers: ambientCG), made by the main process
  // (sourceFetch.js) on the hosts the addons declared, https only, never a private address. `start` answers the
  // status and headers; the body follows as `onEvent` chunks, then end or error. Returns an unsubscribe.
  sourceFetch: {
    allow: (hosts) => ipcRenderer.invoke('source-fetch:allow', hosts),
    start: (id, url, headers) => ipcRenderer.invoke('source-fetch:start', id, url, headers),
    abort: (id) => ipcRenderer.invoke('source-fetch:abort', id),
    onEvent: (listener) => {
      const handler = (_event, message) => listener(message);
      ipcRenderer.on('source-fetch:event', handler);
      return () => ipcRenderer.removeListener('source-fetch:event', handler);
    },
  },

  // Play in window: the application in a window -- and a renderer process -- of its own, which the main process
  // creates (playWindow.js) from a session id; the URL is built there. `onEvent` reports the window's
  // process, its closing and a crash, and the script debugger's protocol events. Returns an unsubscribe --
  // the raw listener never escapes here.
  play: {
    open: (options) => ipcRenderer.invoke('play:open', options),
    close: (sessionId) => ipcRenderer.invoke('play:close', sessionId),
    focus: (sessionId) => ipcRenderer.invoke('play:focus', sessionId),
    // The script debugger (playDebugger.js): one allowlisted DevTools-protocol command to the application window,
    // attaching again after the session was lost, and bringing this Studio window forward when the application
    // stops at a breakpoint.
    debug: (sessionId, method, params) => ipcRenderer.invoke('play:debug', sessionId, method, params),
    debugAttach: (sessionId, options) => ipcRenderer.invoke('play:debug-attach', sessionId, options),
    raiseEditor: () => ipcRenderer.invoke('play:raise-editor'),
    // The VS Code debug port (debugPort.js): on, off or onto another port; its status and the application's stops in
    // VS Code arrive through onEvent. `vscodeRelease` lets an application stopped in VS Code go.
    debugPort: (options) => ipcRenderer.invoke('debugport:set', options),
    vscodeRelease: (sessionId) => ipcRenderer.invoke('play:vscode-release', sessionId),
    onEvent: (cb) => {
      const listener = (_event, payload) => cb(payload);
      ipcRenderer.on('play:event', listener);
      return () => ipcRenderer.removeListener('play:event', listener);
    },
  },

  // Play › Multiplayer's dev host (devHostProcess.js): started by Studio on 127.0.0.1:`port`, or one already
  // there used as it is. `onEvent` says when Studio's own host stopped by itself. Returns an unsubscribe.
  devHost: {
    start: (port) => ipcRenderer.invoke('devhost:start', port),
    stop: () => ipcRenderer.invoke('devhost:stop'),
    status: () => ipcRenderer.invoke('devhost:status'),
    onEvent: (cb) => {
      const listener = (_event, payload) => cb(payload);
      ipcRenderer.on('devhost:event', listener);
      return () => ipcRenderer.removeListener('devhost:event', listener);
    },
  },

  // The Cleo Companion (agentCompanion.js), which runs the agent host for an installed editor: its host's address
  // and token, or null; and a start of the installed companion, `{ok}` or `{ok:false, code, error}`.
  agent: {
    discovery: () => ipcRenderer.invoke('agent:discovery'),
    startCompanion: () => ipcRenderer.invoke('agent:start-companion'),
  },

  // A desktop project is a folder (projectFolder.js). Reads and writes go through the main process, which
  // owns the snapshot and the watcher; `onChange` pushes what changed on disk outside Studio.
  project: {
    registry: () => ipcRenderer.invoke('project:registry'),
    forget: (root) => ipcRenderer.invoke('project:forget', root),
    remember: (root, name) => ipcRenderer.invoke('project:remember', root, name),
    defaultParent: () => ipcRenderer.invoke('project:default-parent'),
    hasCommand: (command) => ipcRenderer.invoke('project:has-command', command),
    pickLocation: (options) => ipcRenderer.invoke('project:pick-location', options),
    pickProject: (options) => ipcRenderer.invoke('project:pick-project', options),
    inspect: (root) => ipcRenderer.invoke('project:inspect', root),
    prepareNew: (root) => ipcRenderer.invoke('project:prepare-new', root),
    open: (root, options) => ipcRenderer.invoke('project:open', root, options),
    close: (root) => ipcRenderer.invoke('project:close', root),
    relist: (root) => ipcRenderer.invoke('project:relist', root),
    read: (root, rels) => ipcRenderer.invoke('project:read', root, rels),
    readBlobs: (root, hashes) => ipcRenderer.invoke('project:read-blobs', root, hashes),
    apply: (root, batch) => ipcRenderer.invoke('project:apply', root, batch),
    gc: (root, hashes) => ipcRenderer.invoke('project:gc', root, hashes),
    writeScaffold: (root, files) => ipcRenderer.invoke('project:write-scaffold', root, files),
    reveal: (root, rel) => ipcRenderer.invoke('project:reveal', root, rel),
    launch: (root, rel, command, line) => ipcRenderer.invoke('project:launch', root, rel, command, line),
    gitInit: (root) => ipcRenderer.invoke('project:git-init', root),
    npmInstall: (root) => ipcRenderer.invoke('project:npm-install', root),
    trashFolder: (root) => ipcRenderer.invoke('project:trash-folder', root),
    takeLaunchRequest: () => ipcRenderer.invoke('project:take-launch-request'),
    installSdk: (root, typesHash) => ipcRenderer.invoke('project:install-sdk', root, typesHash),
    onChange: (cb) => {
      const listener = (_event, payload) => cb(payload);
      ipcRenderer.on('project:changed', listener);
      return () => ipcRenderer.removeListener('project:changed', listener);
    },
    onLaunchRequest: (cb) => {
      const listener = (_event, payload) => cb(payload);
      ipcRenderer.on('project:launch-request', listener);
      return () => ipcRenderer.removeListener('project:launch-request', listener);
    },
    onNpmOutput: (cb) => {
      const listener = (_event, payload) => cb(payload);
      ipcRenderer.on('project:npm-output', listener);
      return () => ipcRenderer.removeListener('project:npm-output', listener);
    },
  },

  // Studio updating itself from GitHub Releases (desktopUpdater.js): the menu bar's Update button reads the
  // state, and `onState` pushes every change; it returns an unsubscribe, and the raw listener never escapes here.
  // `install` restarts into the downloaded version -- Studio saves and closes its project first.
  updater: {
    getState: () => ipcRenderer.invoke('updater:get-state'),
    check: () => ipcRenderer.invoke('updater:check'),
    install: () => ipcRenderer.invoke('updater:install'),
    openRelease: () => ipcRenderer.invoke('updater:open-release'),
    onState: (cb) => {
      const listener = (_event, state) => cb(state);
      ipcRenderer.on('updater:state-changed', listener);
      return () => ipcRenderer.removeListener('updater:state-changed', listener);
    },
  },

  // Commands from the project's `cleo` CLI (controlPipe.js): play, open, ping. Studio says when it can take
  // them (`ready`), answers each one by its id.
  control: {
    ready: () => ipcRenderer.invoke('control:ready'),
    reply: (id, result) => ipcRenderer.invoke('control:reply', id, result),
    onCommand: (cb) => {
      const listener = (_event, command) => cb(command);
      ipcRenderer.on('control:command', listener);
      return () => ipcRenderer.removeListener('control:command', listener);
    },
  },
});
