# Addons

Addons extend Studio, and Project ▸ Addons turns them on or off for this project. An addon brings a panel, a dock tab,
a top-bar button, an online asset library or a background service. The choice is the
project's: it is saved in its Project Settings and travels with its bundle, so one project can have an addon on and
another off.

An addon that is off is not loaded at all: none of its code runs and none of its panels appear. Turning one
on or off applies at once.

Some addons need another one. Such an addon runs only while the one it needs is on: until then its switch
is greyed, with a note naming what it needs. Turning off an addon that others need turns them off too, after
asking.

An addon marked **Experimental** works, but what it does may still change in a later version.

An addon built on another company's service shows that service's own logo beside its name: in Project ▸ Addons, the
new-project list and its dock tab. ambientCG, Poly Haven, Sketchfab and Claude Code do. Each logo is the one its owner
publishes, unchanged.

An addon marked with a monitor works in the desktop app only: the servers it reads do not answer web pages. In a
browser it can be turned on, but its tab says that it needs the desktop app.

## Built-in addons

The addons that come with Studio, grouped the way Project ▸ Addons lists them.

### Studio

Addons that add to Studio itself: its panels, its tools and where its assets come from.

- **ambientCG** *(experimental, desktop app)* — ambientCG's free CC0 materials, HDRI skies and models in an
  **ambientCG** dock tab. Drag one onto the viewport or the Assets explorer and it is downloaded, imported and placed.
  It works in the desktop app only. Off until a project turns it on. See [ambientCG](ambientcg.md) and
  [Asset sources](asset-sources.md).
- **Cleo Prefabs** — Cleo's ready-made gameplay in a **Prefabs** dock tab: a first-person or third-person player, a
  shooter, and the kits they build on. Drag one onto the viewport and it is installed in `/Prefabs` and placed, a
  player as a Start Point. On for every new project. See [Prefabs](prefabs.md).
- **Poly Haven** *(experimental)* — Poly Haven's free CC0 models, materials and HDRI skies in a **Poly Haven** dock tab.
  Drag one onto the viewport or the Assets explorer and it is downloaded, imported and placed. Off until a project
  turns it on. See [Poly Haven](poly-haven.md) and [Asset sources](asset-sources.md).
- **Sketchfab** *(experimental)* — Sketchfab's downloadable models, each under its own license, in a **Sketchfab** dock
  tab. Drag one onto the viewport or the Assets explorer and it is downloaded, imported and placed; downloading needs
  your Sketchfab API token, kept on this computer only. Off until a project turns it on. See [Sketchfab](sketchfab.md)
  and [Asset sources](asset-sources.md).

### AI

Addons that let an AI agent work on the project.

- **MCP server** — the Cleo MCP server and the agent link, through which an AI agent reads and edits the
  open project: Claude Code or Codex in Studio, in a terminal or in an IDE, or Claude Desktop. While it is on, the
  **Agent** chip in the [status bar](interface.md#status-bar) shows the link. Turning it off closes the link, so no agent can reach the
  project. In web Studio and the desktop app, the agent host runs in the Cleo Companion, a small app you
  install once. See [AI agent link](ai-agent-link.md).
- **Claude Code** *(experimental)* — Claude Code in the Agent window beside Studio, signed in with your Claude account,
  working on the open project through the MCP server. It needs the **MCP server** addon. Turning it off ends its
  running session; the agent link stays up for other agents. See [AI agents in Studio](ai-agent-link.md#ai-agents-in-studio).
- **Codex** *(experimental)* — OpenAI's Codex in the Agent window, signed in with your ChatGPT account, working on the
  open project through the MCP server, beside Claude Code when both are on (the window's selector picks the one shown).
  It needs the **MCP server** addon. Turning it off ends its running session. Off until a project turns it on. See
  [Codex](ai-agent-link.md#codex).

A project made before addons existed has the MCP server and Claude Code on, and so does a project whose Claude Code was
on before the MCP server became an addon of its own. A new project chooses in the new-project dialog; the MCP server,
Claude Code and Cleo Prefabs start on there, and Codex, ambientCG, Poly Haven and Sketchfab start off.

## Addon dock tabs

An addon's dock tab opens beside the panel it belongs with the first time the addon is turned on, and from then on
stays where you put it, like any other panel. It hides while an application plays and in Options mode, the way the Logger
does, and Reset Layout, in a mode that shows it, puts it back in its first place. Turning the addon off closes its tab.

Addons come with Studio. Each one other than Studio's own is a folder of Studio's source, written against one public
module, the addon API: a manifest (name, category, docs page, the dock tabs it brings) and a module that, turned on,
hands Studio its components and its asset sources. See [Writing an addon](writing-addons.md).
