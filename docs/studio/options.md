# Options

**Options mode** (the gear at the right of the mode selector) gathers every setting that is not a
node or an asset. It shows three panels over a live viewport, so a change can be judged as it lands:

| Panel | Holds | Scope |
|---|---|---|
| **Engine** | How the engine renders and runs this application | Renderer: the open scene. Runtime: the project, except its Graphics, which is this machine's |
| **Studio** | How Studio behaves for you | This machine, every project |
| **Project** | What belongs to this application and travels with it | The project (exported in bundles) |

## Sections

Each panel's settings come in sections (Engine's Renderer, Performance and Runtime; Project's General, Publishing,
NetSync and the rest), tabbed along the panel's top. The sections are docked inside their panel: drag a tab
to stack it with others, put two side by side or one above the other, or Shift-drag it to float, and it stays
within its panel, which keeps the arrangement on this machine. Tabs that do not fit the panel's width are listed
under the arrow at the end of the strip. **View ▸ Reset Layout**, in Options mode, puts every panel's sections back in
one row of tabs. The section you were on is remembered while Studio is open.

## Engine

### Renderer

Every render setting and debug channel; see [Rendering](rendering.md). These are saved with the
*open scene*, so each scene keeps its own look.

### Performance

The live frame-time breakdown: what the frame costs, and where. See
[Performance HUD](rendering.md#performance-hud).

### Runtime

How every scene runs, project-wide: applied live in Studio's Play and shipped in the published
application's config. **Graphics** is the exception: it belongs to this machine.

**Graphics**

The graphics API Studio renders with on this machine, and the hardware it runs on. The choice is yours alone: it is
saved neither with the project nor with the scene, and Cleo Creator shares it.

| Option | Default | Does |
|---|---|---|
| **Render API** | WebGPU | What drives the renderer: *WebGPU*, or *WebGL 2* for a browser or graphics card without it. It applies when Studio reloads, which **Reload now** does, asking first about unsaved work. Where WebGPU cannot start, Studio runs on WebGL 2 and says why here. A project can publish for either whatever this is set to: see [Publishing](#publishing). |

Below it is what Studio is running on. A browser tells a page little about the graphics card; the desktop app has all
of it. A line the browser gives nothing for is left out.

| Line | Shows |
|---|---|
| **Running on** | The graphics API in use now, which differs from **Render API** until Studio reloads, or when WebGPU could not start. |
| **Native API** | The system's own graphics API underneath: Direct3D, Vulkan, Metal or OpenGL. *Expected, not reported* means the browser does not say, and this is the one it normally uses on this system. |
| **GPU** | The graphics card doing the drawing. On a computer with two, this is the one Studio was given. |
| **GPU type** | *Discrete* (a card of its own), *Integrated* (part of the processor) or *Software* (no graphics card: the processor draws, slowly). |
| **Architecture** | The family of graphics cards it belongs to, as its maker names it. |
| **Driver** | The version of the graphics driver, worth quoting when you report a rendering problem. |
| **Compute shaders** | Whether the graphics card can run general work, such as culling foliage and simulating particles. WebGPU only. |
| **GPU timing** | Whether the [Performance HUD](rendering.md#performance-hud) can measure the graphics card's time for each pass. |
| **Largest texture** | The widest and tallest image the renderer can use here, in pixels. |

**Physics**

How the physics world steps, and how much of it.

| Option | Default | Does |
|---|---|---|
| **Gravity** | (0, −9.81, 0) | World gravity, m/s². Earth is (0, −9.81, 0); a top-down or space application often wants zero. |
| **Max substeps / frame** | 8 | Each frame advances physics in equal substeps of at most 1/60 s, up to this many. Past it the substeps grow longer: the world still covers the whole frame, in coarser steps. Lower is less work on slow frames, and less stable stacks and joints. |
| **Physics backend** | Jolt | The physics engine the application simulates with: *Jolt*, *Rapier* or *cannon-es*. Project-wide rather than per machine, because two engines do not simulate alike: the application must play the same everywhere. Read when the engine starts, so a change applies when the project is opened again. A Rapier application's published player is about 8.7 MB larger, a Jolt application's about 7.5 MB. `?physicsBackend=` in the URL asks for another one for a comparison. A project made before Jolt was the default reads as Jolt unless it was set to Rapier. One that cannot load here falls back to cannon-es, with the reason in the log. See [Physics backends](../reference/physics-backends.md). |
| **Physics thread** | Worker | Where the physics step runs. *Worker* steps it in a Web Worker while the frame renders, taking the solver off the main thread; bodies are drawn interpolated to each frame's time (see [Physics threading](../reference/physics-threading.md)). A device that cannot run the worker (no Web Workers, a single CPU core, a worker that fails to start) steps on the main thread instead. *Main thread* steps it inside the frame. *Auto* starts on the main thread and moves to the worker once physics costs 1.5 ms a frame or 40 moving bodies, and back for a while if the worker stays behind. `?physicsWorker=off` in the URL (or `localStorage.cleo_physics_worker`, which the switch under Performance ▸ Workers sets) overrides it on one machine. |
| **Simulation range** | 0 | Dynamic bodies farther than this from the camera, in metres, are frozen in place: still solid to rays, the camera and other bodies, but not simulated until the camera comes back. 0 simulates everything. A body can opt out (*Always*) or set its own range on its Collider. |
| **Reacting bodies** | 6 | Jolt only: [reactions](reactions.md#physics-backends) run on that backend alone. The most characters whose [reactions](reactions.md) have their whole body (a powered ragdoll, 16 bodies and their muscles) at once. A hit that would only make one flinch or stumble while this many are reacting, or more than 40 m from the camera, moves nothing: the hit still counts (its `reaction:Hit` event, the scripts reading it). A fall always gets its body, taking it from the farthest character that is only flinching. A body lying still leaves the simulation and does not count. 0 lets only falls react. |

**Frame timing**

How the simulation treats a slow frame.

| Option | Default | Does |
|---|---|---|
| **Max frame delta** | 0.1 s | The longest frame the simulation steps. A slower frame (a hitch, a breakpoint, a tab-out) slows the whole application down instead of taking one huge step: at 0.1 s, below 10 fps. |

**Audio**

The mix every sound plays through.

| Option | Default | Does |
|---|---|---|
| **Output volume** | 100 % | The application's volume after the mixer's master bus: a published application starts at it, and an application's own volume option changes it. |

## Studio

### Scripts

Where scripts open, the external editor and its workspace folder, and the code theme.

**Opening scripts**

What happens when you double-click a script, press ✎ on a script slot, or create a new one.

- **Open scripts with** — *Cleo code editor* or *VSCode*. VSCode needs the desktop app, which can
  reach your files; in the browser the option is shown greyed out and scripts open in the built-in
  editor. With VSCode chosen, opening a script opens its file in the external editor; the first one
  sets up the workspace folder if there isn't one. Edits sync back live, and the built-in editor stays
  one click away in the script's tab menu.
- **External editor** — the command the desktop app runs to open the workspace: `code` (VSCode),
  `cursor`, `codium`… A program name on your `PATH`, no arguments.

**Project folder**

The open project's [folder](project-folders.md) (desktop app), where its scripts are the `.ts` files under
`Assets/`, with *Open in VS Code* and *Show folder*. A script saved in another editor is taken in at once. See
[Scripting workflow](scripting-workflow.md#editing-in-vs-code).

**Debugging**

Which debugger stops an application playing in a window (desktop app). See [Debugging scripts](debugging.md).

- **Debug scripts with** — *Cleo* (breakpoints in the script editor, the Debugger panel) or *VS Code* (VS Code
  attaches to the application window). One at a time: an application window takes one debugger.
- **VS Code debug port** — the local port VS Code attaches to (9339), and whether VS Code is attached.
  **Copy launch configuration** copies "Attach to the Cleo app" for a workspace that already has its own
  launch.json.

**Code editor**

How the built-in code editor looks.

- **Theme** — dark or light, for every code surface.

### Viewport

How the Studio camera moves, how gizmos snap, when hover cards open and how Play lets the mouse go.

**Studio camera**

How fast the Studio camera responds, as multipliers on its normal speeds.

- **Fly speed** — how fast it flies, pans and lifts (WASD/QE, right-drag).
- **Look sensitivity** — how fast it turns with the mouse.
- **Shift speed-up** — how much faster it flies, pans and zooms while Shift is held: 4× by default.
- **Zoom to the cursor** — the wheel zooms toward whatever the pointer is over, easing there, by a share of the
  distance to it, so a small thing close by is approached and never flown past. On by default. Off: each wheel
  step moves the camera a fixed distance straight ahead (and the 2D view zooms in instant steps).

**Gizmo snapping**

The move, rotate and scale steps a gizmo drag snaps to while Alt is held.

- **Move step** / **Rotate step** / **Scale step** — in metres, degrees and scale units: 1 m, 15°
  and 0.1 by default.

**Fine drag**

How finely a gizmo moves while Ctrl is held, for small adjustments.

- **Speed** — the share of the pointer's motion a Ctrl-held drag uses: 0.1× by default (ten times finer).

**Hover cards**

A card on the node the pointer rests on, in the scene and a template (see [Hover cards](scene-authoring.md#selecting-and-moving)).

- **Show cards** — the pointer resting still on a node outlines it and opens a card beside the cursor: its name
  and type, the template it is a copy of, its script, its parent and how many children it has. On by default.
- **Delay** — how long the pointer rests still before the card opens: 1 s by default, from 0.5 to 5 s.

**Play**

The application's hold on the mouse and keyboard in Play, in the viewport and in a Play window.

- **Release mouse** — the key that lets the mouse go while the application has it, Esc by default. Pick it
  from the list, or press the target icon and then the key. Outside fullscreen the browser also lets
  the mouse go on Esc. In fullscreen Play (the icon at the viewport's top right, in the browser) the application
  holds every key, browser shortcuts such as Ctrl+W included, so this key alone lets the mouse go, and
  holding Esc leaves fullscreen. Outside fullscreen the browser keeps Ctrl+W, Ctrl+T and Ctrl+N, so
  Studio asks before the tab closes while an application plays.

### Keyboard

Studio's editing shortcuts, each of which can be changed: the gizmo keys (W, E, R, X, and V for vertex snap),
selecting (Ctrl+A, Esc, Alt+← / Alt+→), the view (F, Home, H, Alt+H, Shift+H, and = / - / Alt+0 to zoom a 2D view),
editing (Delete, Ctrl+D / C / X / V / G,
Ctrl+Shift+C / V for transforms, End), the command palette (Ctrl+Shift+P), Tab between Scene mode and Tilemap or
Landscape mode, and the tool keys of those two modes (Tilemap's digits and X / Y / Z; Landscape's Q / W / E and digits).

- Click an action's keys, then press the new ones; Esc cancels. Ctrl stands for Cmd on a Mac, and a letter is the
  same key on any keyboard layout.
- **Clear** leaves an action without keys; **Default** puts its own back; **Reset all shortcuts** puts every one back.
- Two actions on the same keys are marked: only one of them gets the key. A Tilemap or Landscape key is read only in
  its mode, so it can share keys with an action outside it (Landscape's W is Paint there and the Move gizmo
  elsewhere); it is marked only when it shares them with another key of the same mode.

Save, Undo and Redo, F1, the debugger's keys, the camera bookmarks' digits and the brush size keys ([ and ]) stay as
they are. Help ▸ Keyboard
Shortcuts lists the defaults.

### Interface

How Studio's own chrome moves, and what it keeps of work you have not saved.

**Motion**

Whether panels, tabs and graph lines move into place or snap there.

- **Animations** — on by default. A panel you drop or undock glides into place and its neighbours slide to make
  room, tabs slide apart as you drag one over a tab strip and fade in when you switch to them, the scene and asset
  tabs at the top slide when you reorder, open or close them, and graph lines fade in and out as you hover states.
  Off, everything snaps. This is Studio's own switch: it does not follow the system's reduce-motion setting
  (Windows reports "reduce" whenever its own animation effects are off).

**Unsaved work**

What Studio keeps of edits you have not saved yet, should it close without asking.

- **Recover after a crash** — on by default. While a tab has unsaved changes, Studio keeps a copy of them as you
  work, so a crash, a reload or a closed browser tab loses a few seconds at most: the project opens again with
  those tabs back and marked unsaved. See [Recovering unsaved work](projects.md#recovering-unsaved-work). Off,
  nothing is copied and the copies kept so far are deleted; only Save keeps your edits.

## Project

What belongs to this application and travels with it in a project bundle: its name, its saves, how it is published
and embedded in a web page, online play, the input map and the names of its collision layers.

### General

The project's name and main scene, and how its saves are kept.

- **Name** — the project's name in the projects list and on the menu bar's logo button.
- **Main scene** — the scene a published application starts in (the **Start scene** of the Publishing page). Scenes
  load each other from scripts after that.
- **Open at startup** — this project opens as soon as Studio starts, in the browser or the desktop app, instead of
  the project selector. One project at a time: while another one opens at startup, a warning names it, and
  turning this on (or **Replace**) makes this project the startup one in its place. It belongs to this browser or
  this desktop app, not to the project, so a bundle or a copy of the folder does not carry it. A reload, and
  Restart to install an update, still reopen the project you were in.
- **Cleo Creator** — **Receives Cleo Creator assets**: what is saved in [Cleo Creator](../creator/index.md#studio-projects)
  arrives in this project's `/Creator` folder and follows every change made there. Off, nothing new arrives and
  the Creator assets the project has stay as they are, frozen (still read-only); switching it off when the project
  holds some asks first, and switching it back on brings them up to date. New projects start off. The same switch
  as the Creator's **Settings ▸ Studio projects**; like **Open at startup** it belongs to this browser or desktop
  app, not to the project.

**Saves**

How the application's saves are kept (see [Saving and loading](../scripting/saves.md)). Every build of the
application must agree on these, or a player's saves would vanish with an update.

- **Save version** — the application's own save version, written into every save. Raise it when what the application
  saves changes shape; `Saves.onMigrate` then upgrades older saves as they load. 0 by default.
- **Save folder** — where a published application keeps its saves: `<app data>/<folder>/saves` on the desktop
  (`%APPDATA%` on Windows), the storage namespace on the web. Empty = the title, or the project name.
  Set it before the first release and keep it: renaming it loses the saves players already have.

**2D**

How the project's 2D art is made. New tilesets, sprites, Camera 2D nodes and tilemaps start from these, and
the 2D view zooms and snaps by them (see [Tilemaps and 2D](tilemap-2d.md)).

- **Pixels per unit** — how many art pixels fit in one world unit: a new tileset's and a new Camera 2D's
  pixels per unit, the size the 2D view's **1:1** zoom shows art at, and the step of its pixel snap. A scene
  with a Camera 2D uses that camera's value instead. 16 by default.
- **Pixel art** — images become tilesets unfiltered and without mipmaps, so pixels stay crisp, and the 2D
  view's wheel zooms by whole-pixel steps (1:1, 2:1, 3:1 ...). Off: smooth filtering and a smooth zoom. On by
  default.
- **Sprite order** — how a new tilemap orders the sprites among its tiles: **Side view** (a platformer:
  sprites draw over the tiles they stand on) or **Top-down (by Y)** (sprites lower on the screen draw in
  front).

### Publishing

Everything a publish (Project ▸ Publish: web, desktop or desktop installer) makes the application from that is not
its content: the scene it starts in and the scenes it carries, what it runs on, how it presents itself, and whether a
web page may embed it. **Reset publish options** sets the page back to its defaults (the start scene, the physics
backend and embedding are the project's own settings and stay). Every publish opens this page in the publish window first, with its settings
checked (see [Checking the settings](publishing.md#checking-the-settings)).

**Start**

Where the application starts, and which of the project's scenes it carries.

- **Start scene** — the scene the application starts in: the project's main scene, the same setting as General's.
- **Scenes** — the scenes the published application carries, one switch each. A new scene ships until it is switched
  off; the start scene always ships. A scene left out takes the textures, sounds and lighting bakes only it
  used with it, so the application is smaller, and a script's `App.loadScene` does not find it.
- **Autoloads** — templates the application makes once, when it starts (in Play too), and carries alive into every scene
  it loads after: a music director, an inventory, a quest log, a pause menu. They are made in the order listed (the up
  arrow moves one earlier), keep their state, timers and input across `App.loadScene`, and a script reaches one with
  `App.autoload('Its template')` (see [Autoloads](../scripting/scene-and-app.md#autoloads)). Keep them to logic and
  UI: physics belongs to each scene, so a collider in one does not carry over.

**Rendering and physics**

What the application runs on, whoever plays it: the same on the web and on the desktop.

- **Graphics API** — what the application draws with. *Same as Studio* is the one this Studio is set to run on
  (Options ▸ Engine ▸ Runtime ▸ Render API, a setting of this machine), read when you publish; *WebGPU* or
  *WebGL 2* fixes it for the project, whoever publishes. An application asked to run on WebGPU where there is none runs on
  WebGL 2 if it carries the WebGL 2 shaders (below), and says it needs WebGPU if not. The application writes what it runs
  on to the browser console as it starts, with the reason when it is not what it was asked for.
- **WebGL 2 fallback** — ship the WebGL 2 versions of the shaders too, so a WebGPU application also runs where WebGPU
  does not. Off makes a WebGPU-only application, lighter by its GLSL shaders, which tells a player whose browser or
  graphics card has no WebGPU that it needs it. Always on for a WebGL 2 application.
- **Only used shaders** — compile just the shaders this application uses at startup, not all of them: a much
  shorter first launch, and a smaller application: of each shader's variants it ships only those. An effect a script
  switches on in play counts as used when the script names any of its settings (`App.updateRenderSettings({
  dofEnabled: true })`, or `bloomIntensity`), though the application starts with it off; the loading screen prepares
  only those effects. Anything missed still runs when first needed, drawn by the shader's general version (a
  parallax material then draws flat).
- **Load everything at start** — off by default: each scene's textures, sounds and animations load with it, and what
  the next scene does not use is let go. On: every scene's load as the application starts and stay, for an
  application whose scripts name many assets no scene uses ([How an application reads its data](publishing.md#how-an-application-reads-its-data)).
- **Physics backend** — the physics engine the application simulates with: the project's, the same setting as Options ▸
  Engine ▸ Runtime. Studio reads it when the project opens; a publish always uses it. A backend that cannot
  load where the application runs falls back to cannon-es, said in the console.

**Window and identity**

How the published build presents itself. The window size and flags apply to the desktop build; a web
build fills the page it is embedded in, so only the title applies there.

- **Title** — the window or browser-tab title, the desktop installer's product name and the folder a
  publish saves into. Empty = the project name.
- **Version** — the application's own version, as three numbers (`1.2.0`, or `1.2.0-beta.1` before a release): its
  installer's and its package's, and written into `data.bin`. Raise it for every release, since an update is a
  higher version. 1.0.0 by default. It is not the save version below.
- **App id** — the application's app id, reverse-DNS (`com.studio.game`): what Windows installs it under and
  groups its taskbar button by, and what a newer installer must share to install over the old one. A new project
  gets one of its own; an older one keeps the id its installers were always given (`com.cleo.game.` and its
  name), written here at its next publish. Set it before the first release and keep it: changing it makes the
  next installer a different app. See [Application updates](../design/app-updates.md).
- **Icon** — the image the application's icon is made from: the desktop window's, the executable's and the installer's,
  and the web page's favicon. Pick a square one of 512 pixels or more; another shape is fitted inside a square
  with clear sides, and a small one comes out soft. None = Cleo's icon.
- **Cover** — the project's picture: the card the project browser shows for it, instead of its main scene's
  thumbnail. Pick an image, or press the camera to capture the view being edited (the focused pane of a split
  viewport) at 1920×1080 and full detail, without the grid, gizmos, collider wireframes, icons or the selection
  outline. A capture is an image in Assets ▸ Publishing; capturing again replaces it.
- **Window size** — the desktop window's size at launch, in pixels.
- **Start fullscreen** / **Resizable window** — how the desktop window opens, and whether the player
  may resize it.

**Splash and loading**

What the application shows while it starts and while it switches scenes, and the cards it plays first. Left empty, it is
Cleo's own splash, the one Studio opens with, with the application's title and version under it. Scripts can change all
of it: see [Loading screens and intro cards](../scripting/loading-screens.md). **Preview** shows the start-up
screen with made-up progress, then the cards; **Reset splash** goes back to Cleo's.

- **Heading** — the large line. Empty = CLEO ENGINE.
- **Subtitle** — the line under it. Empty = the application's title and version, `Duskwell (1.0.2)`.
- **Background** / **Text colour** / **Accent colour** — the screen's colours; the accent is the logo's glow
  and the bar's. The cross goes back to Cleo's.
- **Background image** — a picture covering the screen, behind the logo.
- **Logo** — the image that fills with progress: Cleo's, an image of the project's (pick it beside), or none,
  which shows a plain bar.
- **Intro cards** — full-screen cards played one after another as the application starts, before its first scene:
  each an image, a line of text, or both, shown for its seconds. A key, a click or a touch skips one. Loading
  goes on behind them.
- **Made with Cleo** — a *Made with Cleo Engine* card before the others.
- **Startup script** — a script run as the application starts, before anything has loaded: it can restyle the
  screens, put up its own, and choose the cards. A script that fails is reported and skipped.

**Embedding**

Whether a web page may put the published web application in a frame and drive it: a dashboard that shows a building, moves
its camera, colours a room when a reading comes in and hears which part the user clicked. The page loads
`cleo-embed.js`, which Publish writes beside the application; [Embedding](../scripting/embedding.md) shows the page's side
and how an application's scripts talk to it. The publish window shows this section only when publishing for the web.

- **Embedding** — answer the page around the application. Off, the application ignores every page, as always, and ships none of the
  code that answers one.
- **Allowed pages** — the web addresses (origins: scheme, host and port, as `https://dashboard.example.com`) whose
  pages may drive the application. A page from anywhere else gets no answer, only a note saying why. `*` lets any page in:
  for testing, never for an application you share.
- **What the page may do** — six switches, one for each kind of call the page may make:
  - **Switch scenes** — the page may load and preload the application's scenes.
  - **Change the scene** — the page may set nodes' properties, show and hide nodes, pause the application and scale its clock.
    Reading the scene, finding nodes and picking are always allowed.
  - **Move the camera** — the page may place the active camera, glide it, and look through another camera.
  - **Send events** — the page may send events the application's scripts hear on the `page` channel.
  - **Send data** — the page may hand records to the application's live data sources and sign them in.
  - **Capture the view** — the page may take an image of what the player sees.

### Credits

Every asset the project downloaded from an [asset source](asset-sources.md) (Poly Haven, Sketchfab): its name, linked
to its page, who made it and its license. A tick marks the ones the published application ships, read from the scenes it
ships and every template; the others are dimmed. A warning triangle marks a license that limits the application (not for
commercial use, no changed versions, editorial only), with the limits in its tooltip.

The copy button at the right of the title puts the credits the application carries on the clipboard: the text a publish
writes into [CREDITS.txt](publishing.md#credits).

### NetSync

Online play: the application runs on a dedicated host its players join (see [NetSync](../design/netsync.md)).
The host reads these from the published application; its own flags and environment variables win.

- **Online play** — publish the application for online play: its NetSync settings go into the build, and its web page
  asks the allocator for a host to join. Off, the application is played alone, as always.
- **Tick rate** — the host's simulation steps per second. 30 suits most applications; every step is sent to every
  player, so more costs bandwidth.
- **Players per session** — how many players one session (one host) takes. 16 at most is what NetSync is
  measured for.
- **Player template** — the template each joining player gets a copy of, once the level's own player
  characters are taken (a Start Point's player is one of those). None: copies of the Start Points' templates at
  the spawns, or, with no Start Point, only the level's own.
- **Spawn point** — where those copies appear, spread out by player.
- **Trust** — how far the host trusts what players say: carried props' positions and claimed hits. Co-op
  checks loosely; Versus checks tightly and refuses claims it cannot confirm.

**Finding a host**

How the published web page finds a host for its player to join.

- **Allocator** — the address of the application's allocator (`cleo-allocator`): the published page asks it for a host
  to join. Empty: the page joins only a host named in its address (`?join=…`).
- **Game mode** — the mode the page asks the allocator for, when its address names none (`?mode=`).

### Data

The application's live data sources: where readings from sensors, machines and services come from, and how their messages
carry them. Data Binding nodes write them into the scene, and scripts read them with `Data`
(see [Live data](data.md), which explains every setting below).

- **Data sources** — the project's sources: pick one to edit it, **+** makes a new one.
- **Connection** — where the readings come from:
- **Name** — what bindings and scripts call the source.
- **Transport** — WebSocket, Server-Sent Events, HTTP (polled), MQTT, Page (handed over by the page that embeds the
  application) or Recording.
- **Address** — `wss://` for a WebSocket or MQTT broker, `https://` for Server-Sent Events and polling.
- **Topics** — MQTT: the topics to subscribe to, separated by commas.
- **Poll every** — HTTP: seconds between two requests.
- **Auth** — None, Token (handed over at run time, never published) or Cookies (the page's own sign-in).
- **Token parameter** — where a token goes on a WebSocket or SSE address (`?access_token=`).
- **User name** — MQTT: the user name the broker knows the application by.
- **Test token** — a token for Connect and Play on this machine only. It is never saved in the project or published.
- **Messages** — how a message carries its readings:
- **Format** — JSON, or CSV with a first line naming the columns.
- **Records** — where the list of records is in a message (`data.sensors`). Empty: the message itself.
- **Key** — the field naming a record's thing (`id`); `$topic` for the MQTT topic.
- **Time** — the field holding when the reading was taken. Empty: when it arrived.
- **Stale after** — seconds after which a thing's last reading counts as stale. 0: never.
- **Recording** — messages kept from the source, played back on application time:
- **Use recording** — play the recorded messages back instead of connecting.
- **Loop** — play the recording again and again.

**Connect** opens the source here in Studio and shows the latest record of every thing it reports; **From the latest
reading** lists the values it carries as fields. **Record** keeps every message that arrives until **Stop**, to play
back with **Use recording**: a twin that runs without its live feed.

The page also holds the project's own map sources, which [Map Tiles](map-tiles.md#map-sources) nodes read their tiles
from beside the open ones every project has:

- **Map sources** — the project's: pick one to edit it, **+** makes a new one.
- **Map source** — the one picked:
- **Map name** — what nodes list it as.
- **Tile address** — a server, a path beside the application or a folder on this computer, with `{z}`, `{x}` and `{y}`
  where a tile's zoom, column and row go, and `{date}` for the node's Date.
- **Holds** — Pictures, or Heights.
- **Heights as** — how a height tile's colours are metres: Terrarium or Terrain-RGB.
- **Tile size** — a tile's side, 256 or 512 pixels.
- **First zoom** — the coarsest zoom it has.
- **Last zoom** — the finest zoom it has.
- **Rows from** — North (XYZ, the usual) or South (TMS).
- **Covers** — the world, or a part of it, whose edges follow: nothing is asked for outside.
- **West** — the part's west edge, in degrees.
- **South** — its south edge.
- **East** — its east edge.
- **North** — its north edge.
- **Credit** — who the tiles are by, shown on screen with the map.
- **Credit link** — the page the credit opens.

### Input

The action map editor; see [Input](input.md). While this page is open the viewport previews the
on-screen touch controls.

### Audio

The place's reverb where no reverb zone reaches the listener, and how the 3D voices are spent. Kept with the mixer in
`ProjectSettings/audio.json`.

**Environment**

The reverb of the place the listener is in when no reverb zone says otherwise.

- **Place** — the reverb everywhere no [reverb zone](audio.md#reverb-zones) reaches: a preset, **Custom**, or
  **None** (the default).
- **Decay**, **Pre-delay**, **Damping**, **Level** — the place's own reverb, for **Custom** (see Reverb zones).

**Captions**

How captions start for a new player; each player's own choice (on or off, sound captions, size, background) is kept in
their save storage. See [Dialogue and captions](dialogue.md#captions).

- **Captions** — shown at all. Off by default.
- **Sound captions** — sounds too ("[door creaks]"), not only what is said.
- **Size** — small, medium or large.
- **Background** — how opaque the band behind the text is.
- **Speaker names** — each line starts with who says it.
- **Max lines** — the most on screen at once, dialogue first.

**Surfaces**

- **Default surface** — the [surface](surfaces.md) wherever nothing else says what the ground or a thing is made
  of: what a footstep or a hit sounds like by default. None by default.

**Spatial voices**

How much of the frame the 3D sounds may spend.

- **HRTF voices** — how many of the nearest spatial voices are placed with HRTF (above, behind, below); the rest pan
  left and right only, which costs far less and is hard to tell apart in the distance. 24 by default.
- **Occlusion rays** — how many rays a frame may cast to test which sounds are behind walls, shared by every
  occluding emitter. 8 by default; 0 turns occlusion off.

### UI theme

The project's styles for its UI: a style is a look a UI element points at with its **Style** row, so
a button styled once looks the same everywhere, and changing the style changes them all.

- **Styles**: each has a name, a style it **builds on** (its values first, this one's over them), the values
  it sets (tick a value to set it), and the same for each **state**: **Hover**, **Pressed**, **Focused**,
  **Disabled**. **Transition** blends a change of state over that many seconds; **Hover sound** and
  **Press sound** play a sound sample as the pointer reaches it and as it is pressed, in the application.
- **Tokens**: named colours and sizes a style's values can use instead of their own: change the token
  and every style using it follows.
- A Text takes its colour from a style's **Text color**, as a button's label does; **Color** is a panel's or a
  button's fill.
- **Fonts**: font files (`.ttf`, `.otf`, `.woff`, `.woff2`) imported into the project and loaded by the
  application, by the family a style or a Text names.

The theme is part of the project's settings and is published with the application.

### Text

The application's text in every language it speaks: its **string tables**. A Text with a **Text key** shows that key's text in
the player's language (see [UI → Text](ui.md#text)); a script asks with `UI.translate(key)`.

- **Languages**: the languages the application has text in, as tags (`en`, `fr`, `pt-BR`). The first is the default; the
  star makes another the default. **Right to left** marks a language written that way, whose text runs right to
  left. A published application starts in the language closest to the player's own; a script changes it with `UI.locale`.
- **Strings**: each key's text in every language. `{name}` in a text is filled by the script that asks for it
  (`UI.translate('greeting', { name })`). Keys ending `.one`, `.few`, `.other`... are a key's plural forms, chosen
  for `count` the language's way. A language left empty shows the default's. Keys named `input.key.ShiftLeft`,
  `input.mouse.left`, `input.gamepad.a`... name a key or a button in each language: key caps and Key Captures show
  that name ("Mayús izq."), and the key's own ("Left Shift") where a language has none.
- **Export** / **Import**: the strings as a CSV, a `key` column and one per language, for a translator; importing
  one adds its languages and fills each key's cells (an empty cell keeps what was there).

UI mode's bar shows the UI in any of these languages, or in **Pseudo**, to test a layout against longer text. The
strings are part of the project's settings and are published with the application.

### Layers

The names of the project's [collision layers](physics.md#layers) and [render layers](scene-authoring.md#render-layers).

**Collision layers** — the names of its 16 layers, one table for its 3D and its 2D physics alike. They are what every layer picker shows: a Collider's, a Trigger's or a 2D body's **Layer** and **Collides
with**, a camera rig's **Blocked by** and **See through**, foot placement's **Trace layers**, and what a 2D AI
**Sees**. They are also what scripts find layers by: `physics.layer('Enemies')`, or `physics2D.layer('Enemies')`
in a 2D scene.

- The first four are the engine's and cannot be renamed: **Default** (tilemaps and everything that does not
  say otherwise), **Ragdoll**, **See Through** and **No Camera**.
- An unnamed layer shows as *Layer N*.
- Renaming a layer changes no body: bodies store the layer, not its name.

**Render layers** — the names of its 32 render layers: what a node is on (Node Information ▸ Render layers) and what
a camera draws (**Renders**) and is lit by (**Lit by**). The render layer pickers show them, and scripts find layers
by them: `renderLayer('Night vision')`.

- The first is the engine's and cannot be renamed: **Default**, which every node is on unless it says otherwise, and
  the only layer whose lights bake into light probes and GI Volumes.
- An unnamed layer shows as *Layer N*. A picker lists the named layers and the next unnamed one.
- Renaming a layer changes no node: nodes and cameras store the layers, not their names.
