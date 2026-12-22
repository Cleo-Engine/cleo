# cleo-mcp

Lets an AI agent drive a **running Cleo Studio** and build an application in it: build and change scenes, write and
attach scripts (with type errors reported back), write materials and data assets (pieces of music, dialogue, AI brains,
effects, tilesets...), set up the project (input actions, layers, physics, render), import content, paint
tilemaps and landscapes, bake nav meshes and lighting, look at the viewport, play the application with keys, a
gamepad or touch, and read its logs. It works live on the project you have open, files what it makes in
folders, and each change is one step on Studio's undo stack.

There are two ways in:
- **Agents inside Studio.** The Agent window (the **Claude** or **Codex** button in the menu bar) runs the user's
  own `claude` (the Claude Code addon) or `codex` (the Codex addon) CLI in a terminal, with these tools connected,
  both side by side. Each signs in with the user's own account, so it runs on their plan.
- **External agents** such as Claude Code or Codex in any terminal or IDE, or Claude Desktop, through the stdio MCP
  server.

Status: cleo-mcp 0.15. Dev builds of Studio run it from this checkout; web Studio and the installed desktop
app run it in the **Cleo Companion** (`applications/companion`), see [In the Cleo Companion](#in-the-cleo-companion).

## Quick start

```sh
cd applications/mcp && npm install          # once
npm run studio:dev                          # engine root; open a project
```

**Agents in Studio:** click **Claude** (or **Codex**, with that addon on) at the right end of the menu bar. That
starts the agent host and then the agent (it must be installed: `claude` on the PATH; `codex` on the PATH or the one
the Codex extension for VS Code ships). The first time, the agent asks you to trust the folder and, if needed, to log
in.

**Claude Code or Codex elsewhere / Claude Desktop:**
```sh
claude mcp add cleo -- node "<engine>/applications/mcp/src/index.mjs"
codex mcp add cleo -- node "<engine>/applications/mcp/src/index.mjs"
```
For Claude Desktop, put the same command in `claude_desktop_config.json` under `mcpServers`.

## How it works

```
 Agent window ──┐                          Claude Code ── stdio ── index.mjs ─┐ (peer)
 (in Studio)    │                          Claude Desktop ─ stdio ─ index.mjs ─┤ (peer)
                ▼                                                               ▼
 Cleo Studio ◀──── ws://127.0.0.1 ────▶  agent host (host.mjs)  ◀─────────────┤
 features/agentBridge   (editor connects out)   ├─ bridge.mjs    the one editor link + peer relay
 runs each command,                             └─ terminal.mjs  the user's `claude` / `codex` in a pty ──┐
 one undo step per call                                          each one's index.mjs is a peer ───────────┘
```

- **The agent host** (`src/host.mjs`) is one long-lived background process that owns the Studio link.
  - It is started on demand by `ensureHost.mjs`: when Studio opens a project with the MCP server addon on
    (via Studio's dev server), or when a stdio MCP server starts.
  - It exits after 15 minutes with nothing connected.
  - Its log is `~/.cleo/agent-host.log`.
- **The stdio MCP server** (`src/index.mjs`) is what Claude Code launches. It serves the tool catalog and
  relays every call to the host as a peer, so several Claude sessions share one editor instead of fighting
  over it. `CLEO_MCP_STANDALONE=1` restores the original setup, where the server owns the link itself.
- **Studio** runs every command against the live project
  (`applications/studio/src/features/agentBridge/commands.ts`). The project lives in its IndexedDB and
  React state.
- **Agents in Studio** (`src/terminal.mjs`): the host runs each agent the Agent window shows in a terminal of its
  own, side by side (`AgentTerminal`: the pty, the mirror, the wire; `TerminalManager` for Claude Code,
  `CodexTerminal` in `src/codexTerminal.mjs` for Codex). Every `term` frame names its agent (`provider`:
  `claude` | `codex`; none means `claude`, from a Studio older than the window), every `term-event` says whose it
  is, and the host advertises the `agents` capability. Studio's end is `features/agentChat/` (`AgentPanel.tsx`,
  `AgentTerminalView.tsx`, `terminalStore.ts`).
- **Claude Code in Studio**: the host runs the user's own `claude`, unmodified, in a pseudo-terminal (node-pty) and
  streams it to an xterm.js terminal in the Agent window.
  - It is started with `--mcp-config` naming this checkout's stdio server, so the session gets the Cleo
    tools whatever is configured, `--allowedTools "mcp__cleo__*"` so they run without a permission prompt
    each (every change is still one undo step; `execute_js` asks every time regardless), and a short
    `--append-system-prompt` saying it runs inside Studio. It starts in the engine checkout
    (`CLEO_CLAUDE_CWD` to change it).
  - It signs in the way Claude Code always does: its own login, through Anthropic. The host never reads,
    stores or passes on a credential, and nothing limits how Claude Code signs in. That is what lets it run
    on the user's Claude plan.
  - A headless xterm in the host mirrors the screen, so a Studio that reloads (or a second tab) gets the
    exact screen back as a serialized snapshot.
  - A parent Claude Code session's variables (`CLAUDECODE`, its session id, its messaging socket) are
    removed from the host and from the hosted session: the host is often started by one such session's MCP
    server but outlives it (`src/env.mjs`).
  - The session keeps running with the window closed. It is stopped once no editor has been connected for
    `CLEO_AGENT_HOST_IDLE_MS`, since its own MCP server would otherwise keep the host up for good.
  - **Conversations** (`src/claudeSessions.mjs`). A fresh session gets an id the host chose
    (`--session-id`); the host then follows Claude Code's record of the process
    (`<config>/sessions/<pid>.json`, which /clear and /resume rewrite) and remembers the conversation in
    `~/.cleo/claude-code-session.json`. A host that starts again is asked by Studio to carry on
    (`start {auto}` → `--resume <id>`), so a dev-server restart or a reboot does not lose the window's
    conversation. The `sessions` op lists the conversations Claude Code saved for the folder it runs in
    (`<config>/projects/<folder>/*.jsonl`: title, first prompt, where it was started, whether another
    Claude Code has it open) for the window's picker, which resumes one with `start {resume: id}`. These are
    Claude Code's own files, read and never written; the host advertises the `sessions` capability.
- **Codex in Studio** (`src/codexTerminal.mjs`): the host runs the user's own `codex`, unmodified, the same way.
  - Found by `CLEO_CODEX_PATH`, then the PATH, then where an npm or a user install puts it, and last the newest
    Codex extension for VS Code (`~/.vscode/extensions/openai.chatgpt-<version>-<platform>/bin/<platform>/codex`).
  - It runs as `codex -p cleo-studio -C <cwd>`: a profile the host rewrites on every start in Codex's home
    (`$CODEX_HOME/cleo-studio.config.toml`), which Codex layers over the user's own config.toml. It holds the `cleo`
    server (`[mcp_servers.cleo]`, the same command and environment as Claude Code's, its tools on
    `default_tools_approval_mode = "approve"`), the `developer_instructions` saying it runs inside Studio, and the
    terminal title (`tui.terminal_title`) the host follows the conversation by. The user's own config and sign-in
    are untouched; it signs in through its own login (a ChatGPT account or a key).
  - **Conversations** (`src/codexThreads.mjs`). The title starts with the thread's id (Codex cuts it short once the
    thread has a title; the full id is then looked up), then the spinner while it works, then the thread's title.
    The host remembers the thread in `~/.cleo/codex-session.json` and resumes it with `codex resume <id>`. The
    `sessions` op lists the threads Codex saved for the folder through Codex's own app server (`codex app-server`,
    JSON-RPC over stdio: `initialize`, then `thread/list` by cwd), a short-lived one per question.
- **Versions.** The host's version is in the discovery file. A stdio server or a dev server that finds an
  OLDER host running replaces it (`ensureHost({ replaceOutdated })`), never a newer one. The MCP server of a
  session the host runs itself (`CLEO_HOSTED_BY`) never replaces it: that would kill its own terminal.

**Discovery.** The host writes `~/.cleo/agent-bridge.json` containing `{role, port, token, pid, version}`.
Studio's Vite dev server serves it to its own pages at `GET /__cleo/agent-bridge`. `POST
/__cleo/agent-host/start` starts the host. Both routes are in `agentBridgeDiscoveryPlugin` in
`applications/app-kit/vite.preset.ts`, and both refuse cross-site requests.

**Security.**
- The host listens on loopback only.
- The Host header must name a loopback address, which stops DNS rebinding.
- A browser Origin must be a local editor origin or the desktop app's `app://studio`, or (in the companion) one of
  web Studios it was built to ask about.
- The first frame must carry the token from the discovery file. This closes the holes behind
  CVE-2025-52882 and CVE-2025-49596. The one exception is the companion's tokenless editors, below: the user
  allows each of them, and the terminal separately.
- `execute_js` runs without a per-call prompt in the hosted session (the Cleo tools are allowed there), and
  under an external session's own permission rules. Studio can refuse it entirely (Agent chip, then
  **Allow code execution**).

**Leftovers from earlier versions.** An in-Studio API-key chat was removed. If you used it,
`~/.cleo/agent-host.json` (its saved API key) and `~/.cleo/agent/` (its working folders) are no longer read
and are safe to delete.

## In the Cleo Companion

Web Studio cannot read a discovery file, and a page cannot start a program. So for web Studio and the
installed desktop app, the host runs inside the **Cleo Companion** (`applications/companion`), a tray app that forks
`src/host.mjs` as an Electron utility process with `CLEO_COMPANION=1`. In that mode the host:

- has a port and a discovery file of its own: **47616** (`COMPANION_PORT`, discovery.mjs) and
  `~/.cleo/companion/agent-bridge.json`. A dev checkout's host (47615, `~/.cleo/agent-bridge.json`) and the
  companion's never meet. The port is strict: if it is taken, the host exits with code 4 instead of taking
  another one (a web Studio only looks there);
- never idles out (the companion stays in the tray); a hosted Claude Code still stops when no editor has been
  linked for `CLEO_AGENT_HOST_IDLE_MS`;
- lets **tokenless editors** in when the user allows them (protocol 2, below);
- mirrors the linked editor's engine declarations and docs into `CLEO_ENGINE_ROOT` (`src/engineFiles.mjs`,
  Studio's `engine.files` command), so `engine_api` and `cleo://docs/` work with no checkout. `cleo://examples/` is
  empty there;
- runs the hosted Claude Code in that mirror (`CLEO_CLAUDE_CWD`), with a stdio server started as
  `<companion executable> src/index.mjs` under `ELECTRON_RUN_AS_NODE=1`, so no Node install is needed.
  `CLEO_COMPANION_EXE` tells that server how to start the companion if the host is gone (`ensureHost.mjs`).

Desktop Studio reads the companion's discovery file through its main process (`app-kit/desktop/agentCompanion.js`)
and links with the token, as a dev page does.

**Protocol 2: editors without the token.** A hello with no token, from an Origin the host may ask about
(`CLEO_MCP_ASKABLE_ORIGINS`, baked into the companion from the `CLEO_STUDIO_ORIGIN` repository variable, or any
loopback page), is put to the user. Only a host with someone to ask (`authorize`, the companion's
`companionLink.mjs`) takes one; a dev host refuses it.

```
editor -> host   {type:'hello', client, want:['terminal']}               no token
host -> editor   {type:'pending', for:'approval'}                         the companion is asking (up to 2 min)
host -> editor   {type:'welcome', server, protocol:2, capabilities, grant:{via:'approval', terminal}}
editor -> host   {type:'ask', want:['terminal']}                          allowed without the terminal: ask for it
host -> editor   {type:'grant', grant, capabilities, refused?}            the answer, or a change from the tray
```

The Origin header decides, never the hello's `client.origin`. Frames sent while the user is asked count for nothing.
A link without the terminal gets no `terminal` or `sessions` capability: its `term` frames are dropped, and no
`term-event` (the Claude Code screen, the saved conversations) is sent to it, because holding the hosted Claude Code
is holding the computer. A token link (a dev page, the desktop app, a peer) gets `grant:{via:'token', terminal:true}`.

Close codes: `4401` bad token (or a tokenless hello the host cannot take), `4403` the user said no or took it back,
`4406` nobody answered in time, `4408` no hello, `4409` replaced by a newer editor.

**The companion's line** (`process.parentPort`, `src/companionLink.mjs`): `approve` / `approve-cancel` / `status` /
`ready` / `fatal` from the host, `answer` / `grant` / `shutdown` from the companion.

## Tools

Every tool loads with the session (`_meta["anthropic/alwaysLoad"]`): the whole catalog is about 6k tokens,
less than the tool-search turn a deferred tool costs on its first use. Inputs are strict: a field a tool
does not take is refused by name, never dropped. Node refs everywhere: `"/A/B"` path, `"#id"`, a unique
name, `"$alias"` from an earlier create in the same call, or `"@selected"` (Studio's selection).

| Tool | What it does |
| --- | --- |
| `engine_systems` | What the engine already has for something, answered by the server itself (`src/systems.mjs`): `need: ["cpu opponent", "sparks on goal"]` gives the systems that do it, each with its nodes and assets, the calls that make it, its docs, what not to write by hand and what a script is still for; `system` gives one, no arguments the whole map. Listed first, for the start of every build. |
| `editor_status` | Project, scenes, active tab and its kind, the scene's dimension (2D/3D), play state (and an application in its own window), the viewport's split, unsaved work, selection. `brief: true` adds the whole project in one answer (`agentBridge/brief.ts`): the scenes, each script on one line (base, fields, handlers, the actions it reads, the events it hears and sends, where it is used), templates and variants, input actions with their bindings, named layers, autoloads. A session's first answer opens with the engine's systems, one line each. |
| `scene_tree` | Outline of the scene, or a type/name search returning paths and ids; the header names the selection and the dimension. `with` adds world position, size or id to each line. |
| `node_get` | One node or several (`nodes`), with `fields` to pick parts: transform, world bounds, children, script fields, shapes, material (type, properties, textures by name), linked assets (tileset, sprite clips, sequence, effect, tilemap layers), variables, the presets it has, and its **settable props**. |
| `scene_edit` | A batch of ops as one undo step, **all or nothing** (`atomic: false` keeps the ops before a failure): `create` (from the Add catalog, a template or a model, taking every field `update` does: material, shapes, script, script fields, props, asset links, tilemap layers), `update`, `delete`, `move`, `attachScript`, `detachScript`, `select`, and for templates `makeTemplate`, `unpack`, `revertOverrides`, `makeVariant`. `create` with `at: [[x,y,z], ...]` places numbered copies (three plain copies add a note to make it a template). `preset` starts a node from one of its Inspector presets (a camera rig's `topDown`, a character's, a controller's senses, weather, wind, a force field, a surface), with `props` on top. Templates, variants and inline materials are filed in `folder`, never the root. Asset links (`assets`) take a tileset, sequence, effect, sprite animation, music, dialogue, brain, surface or player template by name. A tilemap's `layers` are set as the Tilemap Layers panel sets them, by the layer ids `node_get` reports or by name: lit, collision, visibility, opacity, order, parallax, tileset, a new layer (`add`) or `remove` (tiles are painted with `world_edit`). Every op's fields are checked before any op runs. `capture` returns a screenshot of the result. |
| `script_write` | Create or replace a class script, or patch it with exact `edits`, file it in `folder` and attach it; returns the runtime-compile and TypeScript diagnostics. `scripts` writes several in one call and one undo step, ordered so a base class is written before what imports it, and type-checked once at the end. A script past about 300 lines or six handlers gets a note: split it across child nodes or a base class. |
| `asset_read` | An asset's content: a script's source, fields, import path and users; a material's properties; a piece of music, dialogue, AI brain, particle effect, sprite effect, sequence, sprite animation, tileset, surface, landscape material, animator, blend space or bone mask as the JSON `asset_write` takes. `example: true` gives a new one's data, the shape to write: a brain's is a working machine with every goal, sense and operator, a particle system's comes with its presets and modules, a material's with a shader for each mode. |
| `asset_write` | Create or change a data asset (the kinds above, plus a texture's or sound's settings) by name, parsed by Studio's own loader: `data` replaces it, `set` patches paths (`"sections.0.bars": 16`, `"eventTracks.-": {...}` appends, `null` deletes). A field the parser drops is refused with the nearest names. A blend space's samples must be its rig's clips, and an animator state plays one by name (`fieldId`, its axes moved by `fieldInputs`). A brain's goals, senses, operators and states are checked by name. `preset` starts a particle system or a bone mask from one of Studio's. Filed in `folder`, saved into every node using it, linked to nodes with `assignTo`; one undo step. Refused while the asset's tab has unsaved edits. |
| `material_write` | Create or update a material, PBR, cel, foliage, unlit or a custom shader (`type: "custom"`, `shader {source, uniforms, mode, base}`, compiled first: an error names the line and nothing is written; `mode: "screen"` is a pass on a camera), with texture slots by texture name and any other property by name; answers with every property. `instanceOf` makes or updates a material instance that keeps only what differs from its parent. Filed in `folder`. Updates reach everything using it. One undo step. |
| `project` | The project's settings by section, read or changed as data, each change one undo step: `input` (actions and bindings in one compact form: `key:Space`, `pad:a`, `mouse:left`, `wasd`, `stick:left`, `key:KeyQ>negative`), `layers`, `physics`, `audio`, `render`, `uiTheme`, `strings`, `autoloads`, `twoD`, `data` (live data sources), `saves`, `renderLayers`, `netsync`, `features` (what a published application leaves out), `embed`, `splash`, `identity`, `publish` (reading it runs the publish checks; `build` opens the Publish window for the user to accept). A field a section lacks is named. |
| `world_edit` | Paints and bakes the world, one undo step: a tilemap's tiles as a picture (`rows` and a `legend`), cells and filled rectangles, a tileset's terrains autotiled; a landscape sculpted (raise, lower, smooth, flatten, ramp, noise, terrace, erode), its layers painted and its foliage grown; bakes of a nav mesh (2D or 3D), light probes, a GI volume's capture and a water volume's flow. |
| `asset_import` | Brings content in, filed in `folder`: images as textures (`pixelArt` for crisp filtering), audio as `audio.as` says, the choice Studio's import window asks for (a sound effect, a UI sound, a stem of new or named music, a line of new or named dialogue with its text), a model with its `.bin` and textures as a model and its materials, without the windows. From a file or folder on this machine, a URL or base64, read by the MCP server and sent with the call (40 MB at most); or, with `source {from, id, kind}`, an `asset_search` result downloaded and imported as its browser does, with no window and its licence named (a model fits to 2 m unless `normalize` says; `sky: true` makes an HDRI the scene's sky; a prefab installs with its kits, and `place` puts its entry, or `entry`, in the scene at `at` as one undo step, `"replace"` re-pointing the scene's Start Point; `restricted: true` allows a non-commercial, no-derivatives or editorial licence, only when the user asked). Downloads over 200 MB are refused with the smaller variants named. Not an undo step. |
| `asset_search` | The asset-source addons the project has on (Poly Haven, Sketchfab, ambientCG, Prefabs, and any added later): with no arguments, the sources, their kinds and whether downloads need the user's sign-in; with `query` (and `kind`), every source with that kind searched at once, or one with `from`, paged by `offset`. A prefab result says what it places, its controls, the kits it brings, its docs page and the version the project has. Lists only licences an application may be sold with and changed in unless `restricted: true`; marks what the project already holds; `thumbnails: true` returns previews. Never turns an addon on. |
| `asset_list` | Templates, models, materials, landscape materials, scripts, clips, animation fields, controllers, rigs, brains, particles, sequences, sound surfaces, music, dialogue, sounds, textures, tilesets, sprite animations; `ids` adds ids. `tree` (with `folder`) lists the Assets explorer's folders and files as paths. |
| `asset_files` | Changes the Assets explorer as its own actions do: `move` (into a folder, or to a new path, which renames; scripts importing a moved script are rewritten, a template's root is renamed), `newFolder`, `delete` (an asset still in use only with `inUse: true`). `/Poly Haven` and `/Creator` are roots of their own: assets move out of them into the application's folders, never into them, and Creator assets are not renamed or deleted. Moves and new folders are one undo step; deletes are not undoable. |
| `view_capture` | Screenshot of the viewport (the application view during Play): the editing pane of a split view (`pane: "all"` for every pane in one image, `"each"` for one image per pane), optionally framing a node, from up to four angles in one image (`views: "quad"`); `camera: "app"` looks through the camera the application starts with (Studio's icons and grid hidden); `window: true` takes an application playing in its own window (`capture` in the play-window protocol). |
| `play_control` | Play, Simulate, `run` (keep a running application going), pause, stop. A run lasts N seconds (returning early on the first error) with the new log lines; `input` presses keys, mouse buttons, gamepad buttons and sticks (a standard pad per player, read by the application as a real one), touches and swipes, and project actions in the application (a click over UI reaches the element under the cursor, not the application), `watch` samples nodes as numbers (position, yaw, velocity, grounded, animation state, named props); `capture` and `stopAfter` make a test one call. An application in its own window is stopped or paused from here. |
| `ui` | The application's menus and HUD: `tree` lists every UI element with its text or value, its rect in canvas pixels and whether it is interactive, disabled, focused or hidden, and during play the open screens and the focus. In a running application, `press` clicks an element through the page as a player would (a screen covering it takes the click, and is named), sets a slider's `value` or types into a text input (`submit` presses Enter); `navigate` plays the UI map's keys (`["down", "submit"]`) and says where the focus went. |
| `workspace` | Scenes and tabs: list, open, create, rename, set main, duplicate, switch 2D/3D; open an asset in its tab (a template or model tab is then what `scene_edit` edits), switch and close tabs. Leaving unsaved work takes `unsaved: "save"` or `"discard"`. |
| `logs_read` | Console entries after a cursor; repeated lines collapsed. A window application's logs (`App/<scope>`) match their plain scope. |
| `history` | Undo or redo whole steps (not during Play). |
| `scene_save` | Save the active tab. |
| `execute_js` | Escape hatch: async JavaScript in the Studio page; `await track(node)` before changing a node makes the change undoable. |
| `engine_api` | The scripting API, the docs and the example projects' scripts as small lookups, answered by the server itself (no editor needed): a word search, a class with every member (inherited ones too) and the examples using it, one member's signatures and doc, one docs section (the [cookbook](../../docs/scripting/cookbook.md) among them), or `example` words for working scripts and their matching lines. `docs: "<words>"` searches the documentation alone (`area` narrows to scripting, studio, reference...): each section with the passage that holds the words, and the best one whole when it clearly wins. `symbols` and `sections` answer up to 8 lookups at once. |

So *"add a red cube and show me"* is one `scene_edit` (a create op with `material`, `as`, and `capture`),
*"make the selected node spin"* is `script_write` with `attach: ["@selected"]` plus one `play_control`
`{action: "simulate", capture: true, stopAfter: true}`, and *"prove the player walks forward"* is one
`play_control {action: "play", input: [{at: 0.2, key: "KeyW", hold: 1.5}], watch: ["/Player"], stopAfter: true}`
answered with the distance it moved.

**Speed.** Studio runs changes one at a time (two history transactions at once would merge their undo
steps), but pure reads (`status`, `scene.tree`, `node.get`, `asset.list`, `asset.read`, `logs.read`) skip
that queue, so a look at the scene never waits behind a capture, a Play run or a type check. The script type
checker loads in the background after the first call. Results are compact JSON and cut at 40,000 characters,
under Claude Code's 50,000-character limit, past which a result is spilled to a file.

**Cancelling.** A call the client cancels (Esc in Claude Code) is cancelled through the whole chain: the
stdio server passes the request's abort signal to its link, a peer sends `{type:'cancel', id}` to the host,
the host to Studio, and Studio stops the command (a play run lets go of its keys and stops the
application; a change still queued never starts).

**Precision.** `scene_edit` checks every op's fields before running any, then runs them in one transaction
that is rolled back whole if an op fails (`HistoryContext.transaction(..., {atomic: true})`,
`HistoryManager.rollbackBatch`). Asset-library changes are undo entries of the same step, pushed under the
node changes (`pushFirst`), so undo removes a new material only once no node uses it. `props` never write
over an object or an empty link (a sprite's tileset has its own `assets` field), and a miss names the
nearest property. The Add types and asset kinds the schemas list live in `src/catalog.mjs`, which the
Studio suite checks against the real catalog (`applications/studio/tests/agentCatalog.test.ts`).

**Folders and design.** Everything an agent makes is filed: a call's `folder`, or else a folder per kind (`/Scripts`, `/Materials`, `/Templates`, `/Scenes`, `/Audio/Music`, `/AI`, `/Effects`...), never the project root, and the answer says where it went. The instructions ask for feature folders (`/Characters/Player/Scripts`), one job per script on the node it is about, shared behaviour in base classes, and repeated things as templates and variants; `script_write` and `scene_edit` add a note when a call goes the other way.

**Engine API lookup** (`src/engineApi.mjs`). `engine_api` answers from the engine's own type declarations
(`dist/**/*.d.ts`, written by `npm run build`): exactly what `import { ... } from 'cleo'` gives a script and
what `script_write` type-checks against, with the engine's JSDoc. The docs come along split at their
headings.
- The index (about 5,800 symbols and 800 doc sections) is built with the TypeScript compiler in under 2 s.
  It is cached in `~/.cleo/engine-api/`, keyed by the size and time of every declaration and doc file, and
  loads from there in about 0.2 s. The stdio server loads it at startup, off the first lookup's path.
- Answers stay small. A search is under 3,500 characters, and a whole class is listed by name (all 146
  members of `Node` in 2.6k) when signatures would not fit. A docs section replaces reading a 10–43k file.
- When the engine source is newer than its declarations, answers say to run `npm run build`.

Resources: `cleo://docs/...` (all of `docs/`) and `cleo://examples/...` (each example project folder's scripts and docs).

## Effects, hints and the workspace guide

Every change tool's answer ends with **Effects** (`applications/studio/src/features/agentBridge/effects/`): what the
change does to the application, a few lines, problems first. Only what the call touched is looked at.
- `scene_edit` and assignments: a body with nothing under its footprint (it falls), a Collider or Trigger with no
  shapes, a Character with no Collider over it, a scale of 0, what the application camera does not see where it starts, a 3D
  scene nothing lights, what an attached script runs, the names it looks up that the scene lacks, and its empty node
  and asset fields; in a template tab, the scenes and variants the change reaches.
- `script_write`: who runs it (nodes, other scenes, templates), the scripts built on it, added or removed fields and
  changed defaults (stored values stay), input actions it reads that the project lacks, and events nobody sends.
- `project`: actions scripts still read that are gone, actions with no binding on a device, a key on two actions,
  renamed layers in use, and what reaches every scene (physics, autoloads) or only the open one (render).
- `asset_write` and `material_write`: the scenes using the asset.
- Work the engine has a system for, done by hand (`effects/systemEffects.ts`): a pool of nodes moved as particles, an AI
  or a character placed by a script, a velocity bounced at the edges, a camera shaken with random numbers, a brain
  whose states leave all the moving to a script, hidden copies of a mesh. The line names the system and the call. Read
  from the text, so it warns and never refuses. Studio's tests hold it silent on the cookbook, the examples and the prefabs.
  `examples/flux`, whose scripts do such work, is left out of `engine_api` and the resources (`UNOFFERED_EXAMPLES`).

`capture` on those tools also takes `camera: "app"` and `compare: true`: the view before the change is grabbed
first, and the answer joins it and the view after, side by side.

`script_write`'s type errors about the engine's API come back with **API hints** (`withApiHints` in `tools.mjs`): the
closest members of the engine type, or exports of `cleo`, with their signatures, from the `engine_api` index.

In the Cleo Companion, the hosted agents start in the engine mirror, whose `CLAUDE.md` and `AGENTS.md`
(`engineFiles.mjs` `workspaceGuide`) say to work from the tools: `editor_status {brief}` first, `engine_api` for the API
and the docs, Effects, captures. They end with an **API digest** (`EngineApi.apiDigest`): the classes and members the
scripting docs and the reference mention most, rebuilt when Studio's engine files change.

## Testing

```sh
npm test                    # bridge security, peer relay and cancel, the stdio server through the SDK v2 client (strict inputs), the catalog's size budget, hosted terminal (node:test, real sockets, a real pty)
node scripts/smoke.mjs      # end to end through the host against a running editor (its MCP server addon on): an atomic failure, a quad capture, a cel material, an input action bound to keys and a stick, a script patched, WASD and gamepad runs checked by their numbers, a cancelled run, makeTemplate, a piece of music written as data into a folder, a base class and its subclass in one call, copies, a particle system from a preset, a brain that moves a character, a custom shader good and broken, a node preset, a project section, a nav mesh bake, an example lookup, undo of all of it (--keep leaves the result, --workspace also makes a scene)
```

The Studio half is tested by `applications/studio/tests/agentBridge.test.ts` (refs, props, materials, op
fields), `agentPlayInput.test.ts` (input plans, traces, script patches, pane crops), `agentCatalog.test.ts`
(the catalog against Studio), `agentAssetCodecs.test.ts` (asset parsing, dropped fields, `set` paths, copies, folders),
`agentInputBinds.test.ts` (the binding grammar), `agentTilePlan.test.ts` (tile pictures and terrains),
`agentFrameNode.test.ts` and `claudePanel.test.ts`. `test/cookbook.test.mjs` type-checks every script in
`docs/scripting/cookbook.md` against the built engine, as Studio checks a script.

To run the smoke test beside a session you are using, give it its own host and editor: start a Studio dev
server and the smoke script with `CLEO_AGENT_BRIDGE_FILE` and `CLEO_MCP_PORT` pointing elsewhere (and
`CLEO_CLAUDE_PATH` at a stand-in, so the panel does not start a real Claude Code).

## Environment

| Variable | Default | |
| --- | --- | --- |
| `CLEO_MCP_PORT` | `47615` | Bridge port. If it is busy, a free one is taken, and the discovery file says which. |
| `CLEO_AGENT_BRIDGE_FILE` | `~/.cleo/agent-bridge.json` | The discovery file. The host's log and the hosted session's MCP config sit next to it. |
| `CLEO_AGENT_HOST_IDLE_MS` | 15 min | How long the host waits with nothing connected before it exits; also how long a hosted agent keeps running after the last editor left. |
| `CLEO_CLAUDE_PATH` | (the PATH) | The `claude` Studio's Agent window runs. |
| `CLEO_CODEX_PATH` | (the PATH, else the Codex extension's) | The `codex` Studio's Agent window runs. |
| `CLEO_CLAUDE_CWD` | the engine checkout | The folder the agents start in. |
| `CLEO_MCP_STANDALONE` | (off) | `1`: the stdio server owns the Studio link itself, with no host. |
| `CLEO_MCP_ALLOWED_ORIGINS` | (none) | Extra exact origins allowed to connect, comma-separated. |
| `CLEO_COMPANION` | (off) | `1`: companion mode (set by the companion; see [In the Cleo Companion](#in-the-cleo-companion)). |
| `CLEO_MCP_ASKABLE_ORIGINS` | (none) | Companion mode: web Studios that may ask to connect without the token, comma-separated. |
| `CLEO_ENGINE_ROOT` | the engine checkout | Where `engine_api` and the docs resources read the engine from. |
| `CLEO_ENGINE_FROM_STUDIO` | (off) | `1`: mirror the linked editor's engine files into `CLEO_ENGINE_ROOT`. |
| `CLEO_COMPANION_EXE` | (none) | The companion's executable: what `ensureHost` starts when its host is gone. |

## Known limits

- **Web Studio needs the Cleo Companion**, and a browser that lets a page reach the computer it runs on
  (Chrome, Edge; not Safari).
- **One editor per host, newest wins.** A second tab takes the link and the first shows "Agent (other
  tab)".
- **Not undoable:** property changes `execute_js` makes without `track`, a new or duplicated scene, a
  scene rename or main-scene change.
- **Input:** keys, mouse buttons, movement and wheel, gamepad buttons and sticks, touches, and project actions
  through any of those bindings. No pointer lock (a browser grants it only to a real click).
- **Window play** is outside the agent's reach except stop and pause: the application runs in another process.
- **Not undoable:** imports (`asset_files delete` removes one) and a publish build.
- **Missing:** custom (shader) materials and screen materials, lightmap bakes.
- **Asset sources:** only those whose addon the user turned on. A source whose downloads need an account (Sketchfab)
  downloads only once the user has signed in from its tab; the agent never opens the sign-in. A desktop-only source
  (ambientCG) is not reachable from web Studio. A download lands under its source's own folder (`/Sketchfab/...`), as
  Studio's downloads do; `asset_files` moves it into the application's folders.
- **Long calls:** a call's timeout is how long it may go without progress, not its whole length. Studio reports
  progress on a download, a model import and a GI capture (`{type:'progress', id}` frames; MCP
  `notifications/progress` to a client that sent a `progressToken`), which keeps the call waiting for up to 30 minutes
  in all. A call that goes quiet past its timeout is given up on in the server only: Studio is not told to stop, so
  what it was doing may still land (`asset_list` shows it).
- **One hosted Claude Code at a time**, per host. It runs in the engine checkout (the companion: in its engine
  mirror), not in a folder of the project (projects live in IndexedDB).
- **Protocol version.** The stdio server is on MCP SDK v2 (`@modelcontextprotocol/server`); `serveStdio`
  answers both protocol 2026-07-28 clients and 2025-era ones from the same tool catalog.
