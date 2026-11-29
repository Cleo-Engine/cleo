// The tray's menu, from the companion's state. Pure (Electron's Menu.buildFromTemplate takes what this returns),
// so the tests read it.

/** The line that says how the agent host is doing. */
function statusLine(state) {
  switch (state.host) {
    case 'ready': return `Ready on port ${state.port}`;
    case 'starting': return 'Starting the agent host…';
    case 'restarting': return state.problem ? `${state.problem} Restarting…` : 'Restarting the agent host…';
    case 'port-busy': return `Port ${state.port} is taken by another program`;
    default: return 'The agent host is stopped';
  }
}

function hostOf(origin) {
  try { return new URL(origin).host || origin; } catch { return origin; }
}

/** What the linked editor and its Claude Code are doing, as menu lines. */
function linkLines(status) {
  if (!status?.editor) return ['No editor connected'];
  const e = status.editor;
  const lines = [`Editor: ${e.origin ? hostOf(e.origin) : 'connected'}${e.project ? `, "${e.project}"` : ''}`];
  const t = status.terminal;
  if (t?.running) lines.push(`Claude Code: ${t.busy ? 'working' : 'running'}${t.title ? ` (${t.title})` : ''}`);
  else if (t && !t.available && t.problem) lines.push(`Claude Code: ${t.problem}`);
  if (status.peers > 0) lines.push(`${status.peers} agent${status.peers === 1 ? '' : 's'} connected`);
  return lines;
}

/**
 * @param {{ version: string, host: string, port: number, problem?: string | null, status: any,
 *   allowed: { origin: string, terminal: boolean }[], atLogin: boolean | null, update: string | null }} state
 *   `atLogin` null: this run cannot change it (from the repository). `update`: a downloaded version waiting.
 * @param {{ setTerminal: (origin: string, on: boolean) => void, remove: (origin: string) => void,
 *   setAtLogin: (on: boolean) => void, openLog: () => void, openFolder: () => void, checkUpdates: () => void,
 *   installUpdate: () => void, quit: () => void }} actions
 */
function menuTemplate(state, actions) {
  const allowed = state.allowed.length
    ? state.allowed.map((a) => ({
        label: hostOf(a.origin),
        submenu: [
          { label: a.origin, enabled: false },
          { label: 'Can run Claude Code', type: 'checkbox', checked: a.terminal, click: () => actions.setTerminal(a.origin, !a.terminal) },
          { type: 'separator' },
          { label: 'Remove', click: () => actions.remove(a.origin) },
        ],
      }))
    : [{ label: 'None yet: an editor is added when you allow it', enabled: false }];
  return [
    { label: `Cleo Companion ${state.version}`, enabled: false },
    { label: statusLine(state), enabled: false },
    ...linkLines(state.status).map((label) => ({ label, enabled: false })),
    { type: 'separator' },
    { label: 'Allowed editors', submenu: allowed },
    ...(state.atLogin === null ? [] : [{ label: 'Start at login', type: 'checkbox', checked: state.atLogin, click: () => actions.setAtLogin(!state.atLogin) }]),
    { type: 'separator' },
    ...(state.update ? [{ label: `Restart to update to ${state.update}`, click: actions.installUpdate }] : [{ label: 'Check for updates', click: actions.checkUpdates }]),
    { label: 'Open log', click: actions.openLog },
    { label: 'Open data folder', click: actions.openFolder },
    { type: 'separator' },
    { label: 'Quit', click: actions.quit },
  ];
}

/** The tray icon's tooltip. */
function tooltip(state) {
  const editor = state.status?.editor ? ` · ${hostOf(state.status.editor.origin ?? '')}` : '';
  return `Cleo Companion: ${statusLine(state)}${editor}`;
}

module.exports = { menuTemplate, statusLine, tooltip };
