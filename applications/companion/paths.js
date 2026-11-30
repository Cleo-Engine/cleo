// Where the Cleo Companion keeps things, and what it was built with. One place, so main, the host process and the
// tests agree. Every path moves with CLEO_COMPANION_DIR, which isolated tests set (never the user's own folder).
//
//   ~/.cleo/companion/              the companion's data folder (also the agent host's: dirname of its discovery file)
//     agent-bridge.json             the host's discovery file (the desktop editor reads it: app-kit/desktop/agentCompanion.js)
//     agent-host.log                the host's log (host.mjs)
//     companion.log                 the companion's own log, the host's output included
//     companion.json                {exe, version, pid}: where the companion is installed, for its launchers
//     approvals.json                the editors the user allowed (approvals.js)
//     workspace/                    the engine mirror the hosted Claude Code starts in (mcp/src/engineFiles.mjs)

const fs = require('fs');
const os = require('os');
const path = require('path');

/** The agent host's port for the companion: applications/mcp/src/discovery.mjs COMPANION_PORT. */
const COMPANION_PORT = 47616;

function dataDir(env = process.env) {
  return env.CLEO_COMPANION_DIR || path.join(os.homedir(), '.cleo', 'companion');
}

function files(env = process.env) {
  const dir = dataDir(env);
  return {
    dir,
    discovery: path.join(dir, 'agent-bridge.json'),
    hostLog: path.join(dir, 'agent-host.log'),
    log: path.join(dir, 'companion.log'),
    record: path.join(dir, 'companion.json'),
    approvals: path.join(dir, 'approvals.json'),
    workspace: path.join(dir, 'workspace'),
  };
}

/**
 * The agent host's files: installed, `resources/mcp` (staged by tools/companion/stage.mjs); from the repository,
 * the checkout's applications/mcp (with its own node_modules), or CLEO_COMPANION_MCP_DIR.
 */
function mcpDir({ packaged, resourcesPath, env = process.env }) {
  if (env.CLEO_COMPANION_MCP_DIR) return env.CLEO_COMPANION_MCP_DIR;
  return packaged ? path.join(resourcesPath, 'mcp') : path.resolve(__dirname, '..', 'mcp');
}

/**
 * The web editors that may ask to connect: baked in at build time (resources/config.json, written by
 * tools/companion/stage.mjs from CLEO_STUDIO_ORIGIN), plus CLEO_MCP_ASKABLE_ORIGINS. Loopback pages may always ask.
 */
function askableOrigins({ packaged, resourcesPath, env = process.env }) {
  const out = new Set();
  const config = packaged ? path.join(resourcesPath, 'config.json') : path.join(__dirname, 'build', 'stage', 'config.json');
  try {
    const parsed = JSON.parse(fs.readFileSync(config, 'utf8'));
    for (const o of parsed?.askableOrigins ?? []) if (typeof o === 'string' && o) out.add(o);
  } catch { /* no config: loopback pages only */ }
  for (const o of (env.CLEO_MCP_ASKABLE_ORIGINS ?? '').split(',')) if (o.trim()) out.add(o.trim());
  return [...out];
}

module.exports = { COMPANION_PORT, dataDir, files, mcpDir, askableOrigins };
