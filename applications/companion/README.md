# Cleo Companion

The tray app that runs the Cleo agent host (`applications/mcp`: the MCP server and the Claude panel's Claude Code)
for the editors that have no dev server behind them: the **web editor** and the **installed desktop app**. A web
page cannot start programs or read files, so without it the MCP server addon and the Claude Code addon only work
from a dev checkout (`npm run editor:dev`). User docs: [docs/editor/ai-agent-link.md](../../docs/editor/ai-agent-link.md).

```
 web editor (https://editor.cleoengine.com) ──ws://127.0.0.1:47616, no token──┐
 desktop editor (app://editor) ──token from agent-bridge.json (main process)──┤
                                                                               ▼
 Cleo Companion (Electron, tray only)                 agent host (utility process: mcp/src/host.mjs, CLEO_COMPANION=1)
   approvals.js   "Let editor.cleoengine.com in?"  ◀──parentPort──▶  bridge.mjs (tokenless editors, grants)
   trayMenu.js    status, Allowed editors                             terminal.mjs  the user's own `claude`
   osIntegration  cleo-companion://, login item                         └ its MCP server: <companion exe> index.mjs
   companionUpdater  electron-updater, generic feed                         under ELECTRON_RUN_AS_NODE=1
```

- **Its own port and files.** The host listens on **47616**, strictly (a web editor only looks there), and keeps
  everything in `~/.cleo/companion/` (paths.js). A dev checkout's host (47615, `~/.cleo/agent-bridge.json`) and the
  companion's never meet.
- **Web editors are allowed by the user** (approvals.js). The first time an origin connects without the token, the
  companion asks natively, with Claude Code as a separate checkbox, and remembers the answer (`approvals.json`).
  A "no" is not remembered: the editor waits until its user clicks Connect again. Only the origins baked in at
  build time (`resources/config.json`, from the `CLEO_EDITOR_ORIGIN` repository variable) and loopback pages may
  ask. The protocol is in [applications/mcp/README.md](../mcp/README.md#in-the-cleo-companion).
- **The engine comes from the editor.** The host mirrors the linked editor's engine declarations and docs into
  `~/.cleo/companion/workspace/` (where the hosted Claude Code starts), so the companion never depends on the
  engine's version and engine changes never rebuild it.
- **It starts at login** (on at the first run of an installed companion) and from `cleo-companion://start`, which
  the editor's "Start it" link opens. Windows registers both through Electron; on Linux they are `.desktop` files
  naming the AppImage (`~/.local/share/applications`, `~/.config/autostart`), rewritten on every start.
- **It updates itself** from the rolling `companion` release: first check after 30 s, then every 4 hours;
  downloaded in the background, installed on quit or from the tray.

## Run it from the repository

```sh
npm run companion:install          # once (Electron, electron-builder); applications/mcp needs `npm run mcp:install`
npm run companion:dev              # the real app on this machine: ~/.cleo/companion, port 47616
npm run companion:e2e              # isolated end to end (below)
```

From the repository it registers nothing with the system (no link, no login item, no record) unless
`CLEO_COMPANION_INTEGRATE=1`, and runs the checkout's `applications/mcp` with its own `node_modules`.

| Variable | | |
| --- | --- | --- |
| `CLEO_COMPANION_DIR` | `~/.cleo/companion` | Every file it keeps, and Electron's own profile: a scratch folder isolates a test run. |
| `CLEO_MCP_PORT` | `47616` | The host's port. |
| `CLEO_MCP_ASKABLE_ORIGINS` | (none) | More web editors that may ask, comma-separated (on top of `resources/config.json`). |
| `CLEO_COMPANION_TEST_ANSWER` | (none) | `allow`, `allow,terminal` or `deny`: answers the questions. **Unpackaged runs only.** |
| `CLEO_COMPANION_INTEGRATE` | (packaged: on) | `0`: a packaged build under test registers nothing; `1`: a repository run does. |
| `CLEO_COMPANION_MCP_DIR` | `resources/mcp` or `../mcp` | Where the agent host's files are. |
| `CLEO_UPDATES` | (on) | `0`: no update checks. |

## Test

```sh
npm test                                             # approvals, the tray, OS integration, host supervision (node:test)
node tools/e2e.mjs                                   # the app from the repository, isolated
node tools/e2e.mjs --exe dist/win-unpacked/cleo-companion.exe   # a packaged build, isolated
```

`tools/e2e.mjs` runs the companion with every file in a scratch folder, on port 47699, with a fake `claude`. A fake
web editor connects without a token and checks the whole path: the question (answered by the test answer) and its
memory, the engine mirror, the terminal starting the fake `claude`, which starts the MCP server from its
`--mcp-config` on the companion's own executable and calls a tool that the fake editor answers. It also checks that
a foreign origin gets a 403 and a "no" a 4403. A packaged build takes no test answer, so `--exe` links with the
token, as the desktop editor does. It still proves what packaging can break: node-pty and the staged host under
`resources/`.

## Build and ship

```sh
npm run companion:dist             # stage (tools/companion/stage.mjs) + electron-builder for this platform
```

`tools/companion/stage.mjs` writes `build/stage/`. That holds `mcp/`, the agent host's `src` and production
`node_modules` installed for this platform: node-pty is native, so Linux compiles it and Windows takes its prebuild.
It also holds `config.json`, the web editors that may ask. electron-builder ships both as `extraResources` and
writes the installer:

- Windows: NSIS, per-user, one click: `Cleo-Companion-Setup-<v>.exe`.
- Linux: `Cleo-Companion-<v>-x86_64.AppImage`.

It also writes the update feed, `latest.yml` / `latest-linux.yml`. Nothing is signed yet.

In CI (`.github/workflows/release.yml`), a merge that changes `applications/companion`, `applications/mcp` or
`tools/companion` (`tools/ci/affected.mjs` area `companion`) builds both platforms at the release tag. The jobs are
`companion` (on `ubuntu-22.04` and `windows-latest`) and `companion-publish`.
`tools/companion/release.mjs` then puts them on the rolling **`companion`** release, which is a prerelease and never
the latest:

- Each update feed is checked to name this version and its installer.
- `index.json` is merged with the release's current one, so a platform that failed keeps its last installer.
- Upload order: installers and block maps, then the feeds, then the index last, then old versions are deleted.

The companion's version moves in lockstep with the product (`tools/bump-version.mjs`), so its updater always
sees a higher one.

The web editor reads the release through the examples Worker (`tools/ci/examples-worker`). `/companion/index.json`
lists the installers. `/companion/download/<windows|linux>` redirects to the current installer: a download is a
navigation, so it needs no CORS and never streams through the Worker. The desktop editor uses the same links and
opens the download in the browser.
