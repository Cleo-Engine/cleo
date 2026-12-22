# AI agent link (MCP)

*Experimental.*

An AI agent such as Claude Code, OpenAI's Codex or Claude Desktop can work in Studio alongside you. It can:

- build scenes, add nodes and change their properties
- make templates (prefabs) and variants, and place them, one or many at once
- write scripts, several at once, and attach them to nodes
- make materials (PBR, cel, foliage or unlit, with textures from the project), custom shaders, and material instances
- write data assets: pieces of music and their event tracks, dialogue, AI brains, particle effects, sequences, sprite
  animations, tilesets, sound surfaces, landscape materials, animators, blend spaces and bone masks, a particle effect
  or a node started from one of Studio's presets
- set up the project: input actions and their bindings, collision layers, physics, audio, render settings,
  the UI theme and strings, autoloads, live data sources, saves, render layers, online play, embedding, and the publish
  settings, with the publish checks read back
- import images, sounds and models from this computer or a link; a sound is imported for a use it names (a sound
  effect, a UI sound, music, a voice line), as the import window asks you
- search the [asset sources](asset-sources.md) the project has on and import from them (models, materials, HDRI skies
  and prefabs), when the project has nothing that fits: see [Asset sources](#asset-sources)
- paint a tilemap's tiles, sculpt and paint a landscape and grow its foliage
- bake a nav mesh, light probes, a GI volume and a water volume's flow
- open and create scenes, and open assets in their tabs
- organise the Assets explorer: move and rename assets and folders, make folders, delete assets
- take screenshots of the viewport, from up to four angles at once
- play the application, press its keys, a gamepad's buttons and sticks or the touch screen, and read back how things
  moved and what the console said

Three addons make this up ([Addons](addons.md)), each turned on or off for the project in Project ▸ Addons:

- **MCP server**: the agent link, and the **Agent** chip that shows it. With it off, no agent reaches the
  project, in Studio or outside it, and there is no chip.
- **Claude Code**: Claude Code in the Agent window. It needs the MCP server: with that off, Claude Code is off
  too and its switch is greyed.
- **Codex**: OpenAI's Codex in the Agent window, signed in with your ChatGPT account. It needs the MCP server
  too. Off until you turn it on.

The button at the right end of the menu bar (the mark and name of the agent it shows: **Claude** or
**Codex**) opens the **Agent window**: your own agent, running in a terminal inside it. Each agent signs in with
your own account, so it runs on your own plan with no extra charge. See [AI agents in Studio](#ai-agents-in-studio).

An **external agent** works too, such as Claude Code or Codex in a terminal or VS Code, or Claude Desktop,
connected through the **Cleo MCP server** (`applications/mcp`).

All of them go through the **Cleo agent host**, a small background program that holds Studio's link.
It carries out each request on the project you have open, and it lets everything share one editor. In the web
Studio and the installed desktop app, the agent host runs in the **Cleo Companion**, a small app you install
once ([The Cleo Companion](#the-cleo-companion)).

The Agent window is a dock panel: it stays open in every mode and during Play, and you dock, resize or float it
like any other panel.

## Setting it up

The Agent window needs the agent installed on the same computer: Claude Code (`claude` on the PATH; see the Claude
Code setup guide at https://code.claude.com/docs/en/setup), or Codex (see [Codex](#codex) for where
it is found). Then:

- **Web Studio** (in Chrome or Edge): install the Cleo Companion, then connect. See
  [The Cleo Companion](#the-cleo-companion).
- **The desktop app**: install the Cleo Companion. The app starts it when a project opens and links to it
  without asking.
- **From the engine repository** (`npm run studio:dev`): install the agent package once
  (`cd applications/mcp && npm install`) and open a project. With the MCP server addon on, Studio's dev
  server starts the agent host as the project opens. No companion is needed.

For an external agent, also register the MCP server with it. For Claude Code:
`claude mcp add cleo -- node <engine>/applications/mcp/src/index.mjs`. For Codex:
`codex mcp add cleo -- node <engine>/applications/mcp/src/index.mjs`.

## The Cleo Companion

A web page cannot start programs on your computer, so web Studio cannot run the agent host or the agents
itself. The **Cleo Companion** runs them for it: a small app that sits in the tray (the notification area)
with no window of its own. The desktop app uses it too.

**Installing it.** Click the **Agent** chip in the status bar, or open the Agent window: both offer
**Download the Cleo Companion** for Windows or Linux. On Windows, run the installer; it installs for you
alone and starts the companion. On Linux it is an AppImage: make it executable and run it (it needs libfuse2,
as AppImages do). The installers are not signed yet, so Windows SmartScreen asks before running one: choose
**More info**, then **Run anyway**. It is not available for macOS yet.

The companion starts at login, so it is there when you open Studio (turn that off in its tray menu). If
it is not running, the chip's **Start it** link opens it.

**Connecting web Studio.** Click the Agent chip, then **Connect**. Two questions come up the first time:

1. **The browser** asks whether the page may reach apps on this computer (Chrome's *local network access*).
   Allow it. If you blocked it, open the site settings (the icon left of the address) and allow it there.
2. **The Cleo Companion** asks whether to let this Studio in. **Also let it run Claude Code on this
   computer** is a separate checkbox, ticked when the project has an agent addon on. It covers every agent of
   the Agent window, Codex included.

Both answers are remembered: the next time, Studio links on its own. Opening the Agent window in a
Studio you allowed without the agents asks the companion again.

**Why the agents are their own permission.** The MCP server only acts on the project open in Studio.
An agent runs on your computer with your own account, and it can read and change files and run
commands there. Allow it only for the Studio you use.

**The tray menu** shows whether the agent host is ready, which editor is linked and what Claude Code is doing.
It also has these items:

- **Allowed Studios**: each site you let in. **Can run Claude Code** turns its terminal on or off, and
  **Remove** takes it away. A change applies to a linked editor at once.
- **Start at login**: on unless you turn it off.
- **Check for updates**, **Open log**, **Open data folder** and **Quit**. The companion updates itself,
  and the tray offers the restart once an update has downloaded.

**Browsers.** Chrome and Edge work. Firefox also lets a page reach the computer it runs on, but it has not been
tested with the companion yet. Safari does not, so it cannot use the companion: use Chrome or Edge, or the
desktop app.

**What it keeps.** Everything is in `~/.cleo/companion/`: the editors you allowed, its log and the agent host's
log. Its `workspace/` folder is where its Claude Code starts. It holds a copy of the linked editor's engine
type declarations and docs, so Claude Code can look up the engine there.

## AI agents in Studio

The **Agent window** shows an AI agent at work on the project: the program installed on this machine, unchanged,
running in a terminal, with the Cleo tools already connected. It is the same agent you would run in a terminal
yourself.

- **Which agent.** The selector at the top left of the window shows the agent on screen: **Claude** (Claude Code)
  or **Codex**. Click it to show the other one. Both keep running side by side: switching only changes
  which one you see, and each comes back as you left it. An agent whose addon is off is greyed in the list.
- **Docking it.** The window opens as a column of its own at the right edge of the workspace. Drag its tab to
  dock it elsewhere, tab it in with another panel, or float it (Shift+drag); each mode remembers where you put it.
  It stays up in every mode and during Play. Its button in the menu bar, or **Close** in its header, opens and
  closes it. With the window closed, the [status bar](interface.md#status-bar) still shows each agent whose
  session runs: *Claude* while it waits for you, *Claude working* while it works on a turn. A click there shows
  that agent in the window.
- **Using it.** Type to the agent as in any terminal. Its changes to the project show up in the viewport as
  they happen, and each request is one undo step. The Cleo tools run without asking each time, its own
  JavaScript in Studio included (Ctrl+Z undoes any of it; the Agent chip can turn the JavaScript off).
- **This, here.** The agent can work on whatever you have selected: *"make this spin"* means the selected
  node. It can also show you what it did: it takes screenshots of the viewport as part of its changes.
- **It builds with the engine's systems.** The agent is told what the engine already has (AI brains, particle systems,
  camera rigs, physics and the rest) before it scripts anything, and when a script does by hand what one of them does,
  the answer says so and names the system. It is a warning, not a refusal: ask for hand-written code and you get it.
- **It knows the engine.** Before writing a script, the agent looks up the engine API it needs (classes,
  methods, their documentation) straight from the engine, so its scripts use what the engine really has.
- **New lines.** Enter sends what you typed. Shift+Enter or Shift+Space starts a new line instead, as in a
  chat box.
- **Copy and paste.** Select text and press Ctrl+C to copy it; without a selection, Ctrl+C is the agent's
  own interrupt. Ctrl+V pastes. Every other key, such as Esc, goes to the agent.
- **It keeps running.** Closing the window, showing the other agent, switching tabs, reloading Studio or opening
  another project leaves the session running: the screen comes back as it was, and the agent can go on working
  while the window is closed. (A project with that agent's addon off stops it.) It stops 15 minutes after the last
  editor window closes.
- **It carries on.** When the agent host itself starts again (Studio's dev server was restarted, or the
  computer), the window picks its conversation back up instead of starting a blank one. Only a turn that was
  under way is lost.
- **The header** names the conversation, once the agent has given it a title, and its dot is green while
  the agent runs. Hover over the title for the version and where it started. Beside it, one strip holds
  **Conversations** (the chevron), **New session** (+) and **Stop**. **New session** ends the running session and
  starts a fresh one; **Stop** ends it and keeps the conversation. When the agent exits, **New session** and
  **Continue last** (the conversation the window was on) start it again.
- **Earlier conversations.** The chevron opens the conversations the agent saved for the folder it runs in, the
  most recent first, with a search box. The one the window is on is highlighted. Each one shows where it was
  started (this window, a terminal, VS Code) and when it was last used. Pick one to carry on with it: the running
  session ends, its own conversation stays saved, and the agent starts again on the one you picked. A conversation
  open in another Claude Code right now is greyed: close it there first.
- **Text size.** Ctrl+wheel over the terminal makes its text bigger or smaller, for both agents; the window
  remembers it.

### Claude Code

- **Signing in.** While Claude Code is signed out, the window shows its sign-in instead: **Claude subscription**
  (a Pro, Max, Team or Enterprise plan) or **Anthropic Console** (pay as you go). Either one runs Claude Code's own
  sign-in, which opens your browser; if the page shows a code, paste it into the window. Claude Code starts as soon
  as it is signed in. Signed in some other way meanwhile (in a terminal, or in another editor), the window notices
  within a few seconds, or at once when you come back to Studio, and starts it; **Check again** asks right away.
  In a running session, `/login` switches accounts and `/status` shows which one it uses. Cleo never
  sees your password or tokens.
- **Cost.** With a Claude subscription, it counts toward your plan's usage limits. Nothing extra is billed.
  (If `ANTHROPIC_API_KEY` is set where Studio started, Claude Code asks whether to use that key
  instead.)
- **First start.** It starts in the engine folder and asks once whether you trust that folder.

### Codex

The **Codex** addon runs Codex, OpenAI's coding agent, in the Agent window, signed in with your ChatGPT account.

- **Where it is found.** A `codex` on the PATH (the Codex CLI, `npm install -g @openai/codex`), then where an npm
  install puts it, and last the one the Codex extension for VS Code ships with: with that extension installed, there
  is nothing else to install. While none is found, the window says so, with **Check again**.
- **Signing in.** While Codex is signed out, the window shows **Sign in with ChatGPT**, which runs Codex's own
  sign-in in your browser; Codex starts as soon as it is signed in, also when it was signed in some other way
  meanwhile. To use an OpenAI API key instead, run `codex login --with-api-key` once in a terminal: the window never
  takes a key. In a running
  session, `/status` shows which account it uses, and `/logout` signs out. Cleo never sees your password or
  tokens.
- **Cost.** With a ChatGPT plan, it counts toward your plan's usage limits. Nothing extra is billed.
- **First start.** It starts in the engine folder and asks once whether you trust that folder.
- **Its settings.** Codex runs with your own settings (model, sandbox, approvals), plus a profile Studio writes
  for it, `cleo-studio.config.toml` in Codex's home folder (`~/.codex`): the Cleo tools, which run without asking
  each time, and a note telling Codex where it runs. Studio rewrites it on every start, and only this window's
  Codex reads it.
- **Earlier conversations.** The chevron's list is the conversations Codex saved for the engine folder, read
  through Codex itself.

In the Cleo Companion (web Studio and the installed app), both agents start in the companion's engine folder. Its
`CLAUDE.md` and `AGENTS.md` tell them to work through the Cleo tools rather than reading files there. They end with
the engine API at a glance: the classes and members the scripting docs use most.

## The Agent chip

Studio links to agents while the **MCP server** addon is on, whether or not the Agent window is open:
it starts the agent host when the project opens, and starts it again if it stops. An agent running in a
terminal or an IDE with the Cleo MCP server reaches Studio the same way. With the addon off, Studio
makes no call to the agent host at all.

**Agent** sits in the [status bar](interface.md#status-bar) at the bottom of Studio whenever the MCP server addon
is on, and you can always click it: its menu opens upward. Its dot
shows the state of the link:

| State | Meaning |
|---|---|
| Green dot | Linked. The agent's commands run in this Studio. The dot pulses while one is running. |
| **Agent…** | Starting the agent host, or linking to it. |
| **Agent off** | You disconnected: click the chip, then **Connect**. With a red dot, the agent host could not start: the chip's menu says why and has **Retry**. In web Studio and the desktop app, the chip's menu is the Cleo Companion's card: **Connect**, **Start it**, or the download. |
| **Agent…** (amber) | The Cleo Companion is asking whether this Studio may connect: answer its question. |
| **Agent (other tab)** | Another editor tab holds the link. Click the chip, then **Use this tab**. |
| **Agent refused** | The server did not accept this Studio, usually because the server was restarted. Click the chip, then **Connect**. |

The chip's menu shows how many commands have run and the last one. It also has two controls:

- **Allow code execution** lets the agent run its own JavaScript inside Studio, for jobs no other tool
  covers. Turn it off to refuse those requests. The agents in the Agent window do not ask before each run: this
  switch is the control.
- **Disconnect** stops the link until you connect again.

## How the agent builds

The agent builds an application the way Cleo is meant to be used, and its tools steer it there:

- **Everything it makes goes in a folder.** It files a feature together (`/Characters/Player/Scripts`,
  `/Characters/Player/Materials`); given no folder, a script goes to `/Scripts`, a material to `/Materials`, a
  template to `/Templates`, a scene to `/Scenes`, a piece of music to `/Audio/Music`, and so on. Nothing lands at the root.
- **One job per script.** Health, a pickup, a spawner and a HUD readout are separate scripts on the nodes they
  are about, not one manager holding the application. A script that grows past about 300 lines or six handlers comes
  back with a note to split it.
- **Shared behaviour in a base class.** An enemy script that others extend, a pickup that a gem and a key
  specialise.
- **Repeated things are templates, and their kinds are variants.** Placing three plain copies of a node comes
  back with a note to make it a template.

The [Cookbook](../scripting/cookbook.md) shows these with working scripts, and the agent reads it, the API and
the example projects' scripts through its `engine_api` tool.

## What the agent learns from each change

The agent sees the consequences of its work in the same answer, so it can fix a mistake before you notice it.

- **Effects.** Every change the agent makes comes back with a few lines about what it does to the application, problems
  first:
  - A body with nothing under it will fall.
  - A Collider or Trigger with no shapes touches nothing.
  - A Character with no Collider over it has no body.
  - The application camera will not see what was just placed.
  - Nothing lights the scene.
  - A script looks up a node the scene lacks, or a field is still empty.
  - A template change reaches other scenes and variants.
  - A script reads an input action the project lacks, or waits for an event nothing sends.
  - A new default does not reach the nodes that already store a value.
  - An action was removed while scripts still read it, or one key is bound to two actions.
- **Screenshots.**
  - It can look at the scene as the player will see it: through the application's own camera, with Studio's icons and grid
    hidden.
  - It can see before and after a change side by side.
  - It can see every pane of a split viewport, one image each, or an application playing in its own window.
- **API hints.** A script that misnames an engine member comes back with the members it probably meant, with their
  signatures.
- **The project at a glance.** Before exploring, the agent reads the whole project in one answer: scenes, each
  script with what it does and where it is used, templates, input actions, layers and autoloads.
- **The documentation.** The agent searches this documentation and reads the passages that match. A question about
  how something works is answered from the manual and the scripting guide, without reading the engine's files.

## Asset sources

When a request needs art the project does not have ("give this hall a gothic look"), the agent searches the
[asset sources](asset-sources.md) whose addons are on in **Project ▸ Addons**: Poly Haven, Sketchfab, ambientCG,
Prefabs, and any source addon added later. It searches them all at once, can look at their previews, and imports what
it picks the way the source's own tab does: the download shows in the progress popup, where you can cancel it, and the
asset lands in the source's folder with its provenance, so a publish credits it.

- **Only the addons you turned on.** The agent never turns an addon on. Turn one off and the agent no longer sees it.
- **Licences an application may be sold with.** The agent keeps to assets whose licence allows commercial use and changes
  (CC0, CC BY and the like). Non-commercial, no-derivatives and editorial assets are hidden from it unless you ask for
  them.
- **No windows.** A model is imported without the review window. A source's model is fitted to 2 m, as the window
  would start, unless you ask for another size. An HDRI can become the scene's sky, as one undo step.
- **Your sign-in stays yours.** A source whose downloads need an account (Sketchfab) downloads for the agent only after
  you have signed in from its tab. The agent never opens the sign-in; it asks you to.
- **A size limit.** A download over 200 MB is refused, and the agent picks a smaller resolution.
- **What you already have is reused.** An asset the project already holds is placed again, not downloaded twice.

## What to expect

- **Edits land on your undo stack.** Each request the agent makes is one step, labelled with what it did,
  so Ctrl+Z reverts the whole request, including the scripts, materials and templates it made or changed.
  A request that fails part-way changes nothing at all. Opening another scene starts that scene's undo
  history fresh, as it does for you; a new scene stays in the project.
- **Imports are not undo steps.** An image, sound or model the agent imports stays until it is deleted from the
  Assets explorer. An asset downloaded from an asset source comes with its licence, which the agent reports.
- **Publishing is yours.** The agent can read the publish settings and their checks, but a build only opens the
  Publish window for you to accept.
- **Nothing is saved until someone saves.** The agent's edits mark the tab unsaved like yours do. The
  agent saves only when asked.
- **Play stays separate.** While the application runs, the agent can watch it, capture it, read its logs and
  press keys, mouse buttons, a gamepad and the touch screen in it (a test of a player controller), but it
  cannot edit the scene. Stop discards anything changed during play, as it does for you. The agent always plays in Studio: an application
  you started in its own window (Play target **Window**) it can only stop or pause.
- **Mouse look under pointer lock cannot be pressed for.** A browser grants pointer lock only to a real
  click, so an agent tests looking around through a drag binding (a mouse button held while moving).
- **Preview tabs are not edited.** In a material, animation, script or other asset tab, the agent's scene
  edits are refused: it switches back to the scene tab, or opens a template or model in its own tab.
- **Screenshots can move the Studio camera.** When the agent frames a node to look at it, your view moves
  there too. A sheet of four angles puts the camera back afterwards. In a split viewport, a screenshot shows
  the editing pane.
- **Keep the Studio tab visible.** Browsers pause rendering in hidden tabs, so the agent's screenshots
  fail until the tab is back in front.
- **The Assets explorer follows.** The agent moves, renames and deletes assets as the explorer's own actions do:
  scripts importing a moved script are rewritten to its new path, a renamed template's root is renamed, and in a
  desktop project the files and their `.meta` files move on disk. A move or a new folder is one undo step; a delete
  is not undoable, and the agent deletes an asset something still uses only when told to. It keeps the explorer's
  [roots](assets.md#roots): assets move out of Poly Haven and Creator into the application's folders, never into them, and
  Cleo Creator's assets are not renamed or deleted. A desktop project holds a large delete for you to confirm on its
  folder chip, as it does for your own.

See `applications/mcp/README.md` for the tool list, the security model and the known limits.
