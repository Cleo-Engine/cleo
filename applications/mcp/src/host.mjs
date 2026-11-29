#!/usr/bin/env node
// @ts-check
// The Cleo agent host: the one long-lived process that owns the editor link. It
//   - hosts the bridge the editor connects to (bridge.mjs) and advertises it in the discovery file;
//   - relays tool calls from peers: the stdio MCP server every Claude Code session launches (index.mjs);
//   - hosts the user's own Claude Code in a terminal the editor shows (terminal.mjs).
//
// Started on demand, detached, by ensureHost.mjs (from index.mjs or the editor's dev server); exits after a
// while with nothing connected and nothing running. Logs go to ~/.cleo/agent-host.log.
//
//   CLEO_AGENT_HOST_IDLE_MS   idle time before exiting (default 15 min); also how long a hosted Claude Code
//                             keeps running after the last editor went away
//   CLEO_CLAUDE_PATH          the `claude` to host (default: the one on the PATH)
//   CLEO_CLAUDE_CWD           the folder it starts in (default: this engine checkout)
//
// In the Cleo Companion (applications/companion runs this file as an Electron utility process; companionLink.mjs):
//   CLEO_COMPANION=1          companion mode: the port or nothing (no other port is ever taken), no idle exit
//                             (the companion stays in the tray), web editors let in once the user allows them
//   CLEO_MCP_ASKABLE_ORIGINS  the web editors that may ask (comma-separated exact origins; loopback ones may too)
//   CLEO_ENGINE_ROOT          with CLEO_ENGINE_FROM_EDITOR=1: where the editor's engine declarations and docs are
//                             mirrored (engineFiles.mjs), for engine_api and the docs resources

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EditorBridge, describeClient } from './bridge.mjs';
import { DEFAULT_PORT, discoveryFilePath, removeDiscovery, writeDiscovery } from './discovery.mjs';
import { findHost } from './ensureHost.mjs';
import { TerminalManager } from './terminal.mjs';
import { companionLink } from './companionLink.mjs';
import { syncEngineFiles } from './engineFiles.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PKG = JSON.parse(fs.readFileSync(path.join(HERE, '..', 'package.json'), 'utf8'));
const discovery = discoveryFilePath();
const dataDir = path.dirname(discovery);
const logFile = path.join(dataDir, 'agent-host.log');
const IDLE_MS = Number(process.env.CLEO_AGENT_HOST_IDLE_MS) || 15 * 60_000;
/** The Cleo Companion runs this host: its line to the companion's main process, or null. */
const companion = process.env.CLEO_COMPANION === '1' ? companionLink(/** @type {any} */ (process).parentPort) : null;
const ENGINE_MIRROR = process.env.CLEO_ENGINE_FROM_EDITOR === '1' ? process.env.CLEO_ENGINE_ROOT || null : null;
/** Exit codes the companion reads: another of its hosts is still running; its port is taken. */
const EXIT_HOST_RUNNING = 3;
const EXIT_PORT_IN_USE = 4;

fs.mkdirSync(dataDir, { recursive: true });
// The hosted Claude Code starts in the mirror (CLEO_CLAUDE_CWD): it has to exist before the editor fills it.
if (ENGINE_MIRROR) fs.mkdirSync(ENGINE_MIRROR, { recursive: true });
const log = (/** @type {string} */ msg) => {
    const line = `${new Date().toISOString()} [host ${process.pid}] ${msg}\n`;
    try { fs.appendFileSync(logFile, line); } catch { /* best effort */ }
    if (process.stderr.isTTY) process.stderr.write(line);
};

async function main() {
    // Two starters racing (an MCP server and the editor panel at once): the second one bows out.
    const running = await findHost(discovery);
    if (running) {
        log('another host is already running; exiting');
        if (companion) {
            companion.post({ type: 'fatal', code: 'host-running', pid: running.pid, message: `Another agent host (process ${running.pid}) is running.` });
            // The companion's line keeps this process alive: leave once the message is out.
            setTimeout(() => process.exit(EXIT_HOST_RUNNING), 200);
        }
        return;
    }

    const list = (/** @type {string | undefined} */ v) => (v ?? '').split(',').map(s => s.trim()).filter(Boolean);
    const bridge = new EditorBridge({
        port: Number(process.env.CLEO_MCP_PORT) || DEFAULT_PORT,
        token: crypto.randomBytes(24).toString('base64url'),
        allowedOrigins: list(process.env.CLEO_MCP_ALLOWED_ORIGINS),
        askableOrigins: list(process.env.CLEO_MCP_ASKABLE_ORIGINS),
        authorize: companion?.authorize,
        strictPort: !!companion,
        serverInfo: { name: 'cleo-agent-host', version: PKG.version },
        capabilities: ['terminal', 'sessions'],
        log,
    });
    // Ready before the editor can connect: its first attach must find the terminal's state.
    const terminal = new TerminalManager({ bridge, dataDir, discoveryFile: discovery, log });
    await terminal.init();
    let port;
    try {
        port = await bridge.start();
    } catch (err) {
        if (!companion || /** @type {any} */ (err)?.code !== 'EADDRINUSE') throw err;
        log(`port ${bridge.requestedPort} is taken by another program; exiting`);
        companion.post({ type: 'fatal', code: 'port-in-use', message: `Port ${bridge.requestedPort} is taken by another program.` });
        terminal.dispose();
        setTimeout(() => process.exit(EXIT_PORT_IN_USE), 200);
        return;
    }
    writeDiscovery(discovery, {
        role: 'host', port, token: bridge.token, pid: process.pid, version: PKG.version, terminal: true,
        ...(companion ? { companion: true } : {}), startedAt: new Date().toISOString(),
    });
    log(`listening on ws://127.0.0.1:${port} (version ${PKG.version}${companion ? ', in the Cleo Companion' : ''})`);
    companion?.post({ type: 'ready', port, version: PKG.version });

    /** When the last editor went away; null while one is connected. */
    let editorGoneAt = /** @type {number | null} */ (Date.now());
    /** What the companion's tray shows; sent when it changes. */
    let lastStatus = '';
    const report = () => {
        if (!companion) return;
        const c = bridge.connected ? bridge.client : null;
        const t = terminal.state();
        const status = {
            type: 'status',
            editor: c ? { origin: c.origin ?? null, project: c.project?.name ?? null, via: bridge.grant?.via ?? null, terminal: !!bridge.grant?.terminal } : null,
            peers: bridge.peers.size,
            terminal: { available: t.available, running: t.running, busy: t.busy, problem: t.problem?.message ?? null, title: t.title },
        };
        const text = JSON.stringify(status);
        if (text === lastStatus) return;
        lastStatus = text;
        companion.post(status);
    };

    bridge.on('connected', client => {
        editorGoneAt = null;
        log(`editor: ${describeClient(client)}`);
        if (ENGINE_MIRROR) void syncEngineFiles(bridge, ENGINE_MIRROR, log);
        report();
    });
    bridge.on('disconnected', () => { editorGoneAt = Date.now(); report(); });
    bridge.on('peer-connected', () => report());
    bridge.on('peer-disconnected', () => report());
    // The user took the terminal back from the web editor holding it: its Claude Code goes too.
    bridge.on('terminal-revoked', () => { if (terminal.running) terminal.stop('Claude Code was turned off for that editor'); });
    companion?.onGrant((origin, grant) => bridge.regrant(origin, grant));

    // Exit once nothing has needed us for IDLE_MS. A hosted Claude Code keeps its own MCP server connected as
    // a peer, so it would keep the host up forever: it is stopped once no editor has shown it for IDLE_MS.
    let idleSince = Date.now();
    const timer = setInterval(() => {
        if (terminal.running && editorGoneAt !== null && Date.now() - editorGoneAt > IDLE_MS) {
            terminal.stop(`no editor for ${Math.round(IDLE_MS / 60000)} min`);
        }
        report();
        const busy = bridge.connected || bridge.peers.size > 0 || terminal.running;
        if (busy) { idleSince = Date.now(); return; }
        // The companion keeps its host for as long as it runs: a web editor cannot start one.
        if (!companion && Date.now() - idleSince > IDLE_MS) void shutdown('idle');
    }, 5000);

    let closing = false;
    const shutdown = async (/** @type {string} */ why) => {
        if (closing) return;
        closing = true;
        clearInterval(timer);
        log(`shutting down (${why})`);
        removeDiscovery(discovery);
        terminal.dispose();
        await bridge.close().catch(() => {});
        process.exit(0);
    };
    process.on('SIGINT', () => void shutdown('SIGINT'));
    process.on('SIGTERM', () => void shutdown('SIGTERM'));
    companion?.onShutdown(() => void shutdown('the companion is quitting'));
    process.on('exit', () => removeDiscovery(discovery));
    process.on('uncaughtException', err => log(`uncaught: ${err?.stack ?? err}`));
    process.on('unhandledRejection', err => log(`unhandled rejection: ${/** @type {any} */ (err)?.stack ?? err}`));
}

main().catch(err => { log(`fatal: ${err?.stack ?? err}`); process.exit(1); });
