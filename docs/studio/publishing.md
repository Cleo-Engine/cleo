# Publishing

**Project ▸ Publish** in the menu bar turns the project into a playable build.

## Targets

| Target | Produces | Available |
|---|---|---|
| **Web (HTML)** | `index.html`, the player's modules, `game.bin` and the `packs/` beside it | Everywhere. In the desktop app it writes to a folder you choose; in the browser it downloads a `.zip`. |
| **Desktop (Electron)** | A runnable application folder | Desktop app only. |
| **Desktop installer** | A native installer | Desktop app only. |

## Checking the settings

Every publish, whatever its target, first opens the **publish window**: the project's Published application options,
the same page as Options ▸ Project ▸ [Published application](options.md#published-application), with what the application will be
made of checked above them. Change anything there and **Publish** builds with it; **Cancel** (or Esc) publishes
nothing.

The checks say what the build will do, not only what is wrong:

- **Errors** stop the publish until they are fixed: a project with no scene open.
- **Warnings** are worth a look first: no start scene (the application starts in the first scene), a script that loads a
  scene left out by name (`App.loadScene('Crypt')`), an autoload whose template is gone, a web application on WebGPU with
  no WebGL 2 fallback, a desktop version that is not one (the application ships as 1.0.0), an icon image that is gone, not
  square or under 256 px, online play naming a player template that is gone, and downloaded assets whose license
  limits the application: not for commercial use, no changed versions (NoDerivatives), or editorial only.
- **Notes** say what a publish fills in: the name the application takes when it has no title, the app id a first desktop
  publish fixes, the default icon, a multiplayer application with no allocator, ShareAlike assets, and how many downloaded
  assets [CREDITS.txt](#credits) names.

## What happens

After the publish window, two reported phases:

1. **Serializing scene** — the open scene is taken from the **live** editor, so unsaved edits are
   included, and every other scene is re-resolved against the current libraries. Textures are
   embedded once and shared.
2. **Building and writing files** — scripts are extracted and obfuscated, assets are packed and
   compressed (see [Compression](#compression)), and the output is written or zipped. The Console then says how
   big the application's data is (`game.bin` and its pack files) and how much compression saved.

Every scene's render settings and the project's input map are written into the build. The open scene's
are taken live from the renderer, the others as last saved.

## What ships, and what does not

| Kept | Dropped |
|---|---|
| Every scene the project ships (Options ▸ Project ▸ Published application ▸ **Scenes**), with the **start scene** as the entry point | Editor-only nodes: the grid, gizmos, light icons, collision wireframes, the navmesh preview; the scenes left out, and what only they used |
| Textures that something references | Textures nothing references |
| Audio sources and sound samples, with their loop points, fades, buses and effects | The AI brain library — brains are embedded on their controllers |
| Terrain data, DEFLATE-compressed; meshes, clips and opaque PNGs compressed losslessly ([Compression](#compression)) | The authoring data for the **unused dimension** |
| Scripts, obfuscated | |
| The engine, as the player's modules the application needs | The physics backends the application does not run on |
| Every shader's general version, and the variants the application uses (with **Only used shaders**) | The other shader variants; the WebGL 2 shaders when **WebGL 2 fallback** is off |
| The features the project keeps ([Project features](project-features.md)) | The nodes, render settings and shaders of the features it leaves out; publishing asks first when the application still uses one |
| | Studio's tools: the model importers, the script compiler and the movie renderer. A script in a published application cannot import them from `cleo` |
| `CREDITS.txt`, when the application ships downloaded assets ([Credits](#credits)) | The key you signed in to an asset source with: it never leaves this computer |

Editor-only nodes are **structurally absent**, not merely hidden — there is no flag left to turn
back on.

### Compression

A publish compresses `game.bin` **losslessly**, with one exception: textures encoded for the GPU, each by its
[Compression](assets.md#compression) setting. Everything else reads back exactly the bytes an uncompressed build would.
Each part is compressed on its own, so an application still reads only the parts it needs, from any host.

| What | How it ships |
|---|---|
| Textures whose Compression is Auto, Small or Quality | KTX2 (Basis Universal), converted on load to the GPU's block format: a quarter to an eighth of the GPU memory, and a smaller download. Lossy |
| Meshes | Indices and vertex attributes through meshoptimizer's index and vertex codecs, then DEFLATE |
| Animation clips, skins, the scene data and the rest of the manifest | DEFLATE |
| PNG textures with no transparency, 8 bits a channel and no colour profile | Lossless WebP, when that is at least 3% smaller and decodes to exactly the same pixels |
| Other textures (JPEG, WebP, PNG with alpha, 16-bit), sounds, GI bakes, landscape and tilemap data | As they are: they are compressed already |

The WebP and image rows are for the textures left as images. A part that compression would not make at least 5%
smaller ships as it is. Encoding a texture as KTX2 takes seconds and converting one to WebP a moment, so each result is
remembered in the browser's storage and the next publish reuses it; a texture no publish has used for 60 days is
forgotten.

The browser's `.zip` DEFLATEs the page and the scripts, and stores `game.bin`, its packs and the images as they are.

**Play in window** packs the application uncompressed: it reads it once from local storage, so compressing it would only
make it start later.

> **The unused dimension is discarded.** A 2D build drops 3D authoring data and a 3D build drops the
> 2D data. That is also why changing a scene's dimension warns first: the loss is real.

## Credits

An application that ships assets downloaded from an [asset source](asset-sources.md) (Poly Haven, Sketchfab) carries a
`CREDITS.txt` beside it: for each downloaded asset the built application uses, its name, who made it, its page, its license
with a link to the license's text, and what Studio changed in it (textures reduced in size). Most of Sketchfab's
models are Creative Commons Attribution, whose license asks that whoever meets the work can see who made it, and
Sketchfab's terms ask that the credit of what you build with its models reaches everyone who plays it. So the file is
written with every target:

- **Web** — beside `index.html`, in the folder or the `.zip`. Keep it with the application wherever you host it; the
  folder's README says so.
- **Desktop** — in the application's folder.
- **Desktop installer** — beside the installer, and beside the installed application's executable.

The file lists only what the application ships: an asset downloaded and then left unused in the project is not in it, and a
application with no downloaded assets gets no file. Poly Haven's assets are CC0 and need no credit, but are listed too.
Options ▸ Project ▸ [Credits](options.md#credits) shows the same list before a publish, with a button that copies the
file's text, for a credits screen of the application's own.

## The main scene

A build starts in the project's main scene, set in
[Scene settings](scene-authoring.md#scene-settings) or as the **Start scene** of Options ▸ Project ▸
[Published application](options.md#published-application). Scripts move between scenes with `App.loadScene(name)`. That page also
picks which scenes the build carries.

## What it runs on

The build runs on the graphics API and the physics backend the project chooses, on every target: Options ▸
Project ▸ [Published application](options.md#published-application) ▸ **Graphics API** (by default the one this Studio runs on, read
when you publish) and **Physics backend** (the project's). As it starts, the application writes what it runs on to the
browser console (the desktop build's developer tools), and the reason when it is not what it asked for: a WebGPU
application on a machine without WebGPU, or a physics backend that could not load, falls back and says so.

Before a scene starts, under the loading screen ("Compiling shaders"), the application builds every shader the scene draws
with and every one what it can spawn needs: a copy of each template is drawn once, its particles emitting, then
taken away. So a gun's first shot, or the first enemy a spawner makes, does not stall the application while its effects'
shaders compile. A scene loaded by `App.loadScene` does the same, for up to 30 s.

A common shape is three scenes: a menu, the application, and an end screen — with a two-line button script
in each.

## The player contract

A published application carries a **contract number** saying what the packer emitted, and the player checks
it in two directions: publishing refuses when the built player is stale, and a player refuses to
boot an application newer than itself.

It exists because ignoring an unknown field degrades **silently** — flat terrain, a missing HUD,
characters stuck in bind pose. A loud refusal is better than an application that looks broken for no
apparent reason.

Practical consequence: after upgrading the engine across a contract bump, **republish**. The history
is in [File formats](../reference/file-formats.md#player-contract).

## Testing a build

Play mode is a faithful preview of most things, but a few differences only show up in a real build:

| Check | Why |
|---|---|
| Scene transitions | Play mode starts in the scene you have open, not the main scene. |
| Every scene loads | A scene you have not opened recently may reference something you deleted. |
| Textures are present | Only *referenced* textures ship. Anything reached by a name built at runtime will be missing. |
| Terrain and foliage | The dimension strip and compression happen only at publish. |
| The HUD at other resolutions | Resize the window; the UI should scale, not drift. |
| Audio | Sound is silenced while authoring, so a build is the first place you hear the mix. |

The first two are the ones that actually catch bugs.

## Sharing

A web build is a folder of static files — any static host will serve it. The desktop targets produce
a runnable app and an installer respectively.

A desktop application is served from its own folder over `game://app`, with the two headers that make a page
cross-origin isolated. The physics worker then hands each step back through shared memory rather than a
message, which keeps frames from waiting on it. A web build gets the same where its host sends those
headers:

```
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: credentialless
```

The build includes a `_headers` file with them, which Netlify and Cloudflare Pages read. Without them the
application runs all the same.

### The application's data: game.bin and packs/

`game.bin` is the index of the application's data. The data itself is in the `packs/` folder beside it, files of at
most 24 MiB, so every common static host takes them (Cloudflare Pages takes up to 25 MiB a file). Keep the two
together. A large file such as a long video or a large texture is cut across several packs and read back joined.

Each pack is named by its content (`packs/<hash>.bin`):

- **Caching:** a host or CDN can let browsers keep the packs for good. `game.bin`, `index.html` and
  `game.scripts.js` change with each publish, so they must not be cached like that. The build's `_headers` already
  says so for the hosts that read it.
- **Republishing:** the scenes you did not change keep their packs and names. A host that keeps the files it has
  takes only the new ones, and a returning player downloads only those.

### How an application reads its data

A running application never holds all of its data. It reads the parts it needs when it needs them:

- **At start:** the index, then what the application needs before any scene. That is the templates (a script may
  spawn one anywhere) with their textures, sounds and animations, plus the faces, the splash's pictures and the
  surfaces' sounds.
- **As each scene loads:** its meshes and landscape, and its own textures, sounds and animations. The scene starts
  once its textures are in.
- **When a scene is left:** the textures, sounds and animations it used are let go, unless the scene taking its
  place, a scene built ahead of time (`App.preloadScene`) or the start set needs them. Coming back to the scene reads
  them again, from the browser's cache on the web.

What it reads goes once the engine has it. A texture keeps its decoded picture only when a UI image shows it or it
is a colour-grading LUT.

A texture or sound that a script names but no scene uses (an id built from a string at runtime) is loaded the moment
it is asked for. It shows or plays a moment late, and the browser console names it. To load it with its scene,
name it in a field of a script on that scene (a `Texture` or `Sound` field, [Attribute types](../scripting/attribute-types.md)), or turn on
[Load everything at start](options.md#published-application), which loads every scene's assets at start and keeps them.

| Where it runs | How the data is read |
|---|---|
| Desktop build | A part at a time, from the application's folder. An installer puts `game.bin` and `packs/` beside `app.asar`. |
| Play in window | A part at a time, from the copy Studio leaves in the browser's storage (one file, the packs inside it). |
| Web build, on a host that serves byte ranges | A part at a time. Most static hosts and dev servers do, `npx http-server` among them. |
| Web build, on a host that does not | Each pack whole, the first time something in it is needed. `python -m http.server` is one. |

A script can still point a UI image at any texture: the application reads that picture again and shows it a few
frames later. Textures in a published application cannot be saved back out (`serializeTexture` returns nothing),
because the application does not keep their files.

> **Desktop builds before this one** had a `preload.js` that read the whole file into the application. A new
> publish into the same folder deletes it.

> **Desktop builds before this one** opened the application from `file://`. Anything an application kept in browser
> storage (`localStorage`, IndexedDB) belongs to that origin, so a player's data from such a build does
> not carry over to a newer one.

### Saves

What an application saves with `SaveGame` (see [Saving and loading](../scripting/save-game.md)) is kept apart from
the application itself, so an update or a reinstall keeps it:

| Build | Where saves are kept |
|---|---|
| Desktop | One file per slot, `<slot>.cleosave`, in `<app data>/<save folder>/saves`: on Windows `%APPDATA%\<save folder>\saves`, on macOS `~/Library/Application Support/<save folder>/saves`, on Linux `~/.config/<save folder>/saves`. The save it replaced is kept beside it as `<slot>.cleosave.bak`. |
| Web | The browser's storage for the site the application is served from, under the save folder's name. Clearing the site's data deletes them. |

The **save folder** is set in Options ▸ Project ▸ General ▸ Saves; empty, it is the application's title. Set
it before the first release and keep it: an application published under another one does not find its players'
saves. Saves made while playing in Studio are the project's Play saves (the [Saves panel](saves.md)),
and never ship.

The desktop application's page is still sandboxed: its one preload, `gamePreload.js`, lends it the save folder
through four calls that take slot names, never paths.

### Identity, icon and updates

What a build says about itself comes from Options ▸ Project ▸ Published application:

| Setting | Where it goes |
|---|---|
| **Title** | The page's `<title>`, the desktop window's title and the installer's product name. |
| **Version** | The desktop application's `package.json`, so its installer's name and its `latest.yml`, and `game.bin`'s manifest. |
| **App id** | The installer, the Windows taskbar grouping, and `game.bin`'s manifest. An installer upgrades an install with the same app id. |
| **Icon** | `icon.png` (512 px) and `icon.ico` (16 to 256 px) beside the application: the web page's favicon, the desktop window's icon, and the executable's, the installer's and the uninstaller's. |
| **Splash and loading** | The start-up splash, written into `index.html` so it shows before anything has loaded; Cleo's logo as `cleo/logo.png` and `cleo/logo-pixel.png`, its typeface (Outfit, for CLEO ENGINE and the application's name) as `cleo/outfit.ttf` with its licence, and the images the settings pick as `splash/<id>.<ext>` beside it. The startup script ships with the application's scripts. |

### The start-up screen

A published application opens on Cleo's splash, the one Studio opens with: Cleo's logo filling as the application loads, with
the application's title and version under **CLEO ENGINE** (`Duskwell (1.0.2)`). It is in the page itself, so it is there
from the first paint, and one progress bar runs through the whole start-up: the download, starting the graphics
and compiling shaders, the textures, and building the first scene. The intro cards, when the application has any, play
over it while loading goes on behind them. Options ▸ Project ▸ Published application ▸ **Splash and loading** restyles it,
and a startup script can restyle or replace it: see [Loading screens and intro cards](../scripting/loading-screens.md).

A texture encoded for the GPU loads in two steps. Its small mip levels, up to 128 pixels a side, are read during
start-up, and the first frame waits only for those. Its larger levels are read after the first frame, from `game.bin`
on disk in a desktop application and by HTTP range requests on the web, so the scene may look soft for a few seconds on
a slow connection. A model's textures are read only as large as the model is drawn on screen: the level whose texels
match the screen's pixels, from how much of the mesh one stretch of its texture covers. Finer levels follow as you come
closer. Textures the renderer does not measure (a decal's, a sprite's, a landscape's) read every level.

The textures share a memory budget: 512 MB on desktops, 192 MB on phones and tablets, or **Options ▸ Engine ▸
Renderer ▸ Texture budget**. Past it, a texture out of view for a while gives its finer levels back, then textures
holding more than they are drawn at give the surplus back, then every texture is read a level softer until they fit.
**Texture detail** next to it reads every texture softer or sharper than the screen needs, and the Low quality tier
reads them a level softer. The Performance panel's **Memory** section shows what they hold and want.

In the dungeon example, over a 50 Mbit/s connection, the first frame came after 24 s instead of 38 s. Once the
textures were read, they held 68 MB of GPU memory, against 175 MB with every level.

A desktop installer is written with its update files beside it: `latest.yml` (`latest-mac.yml`,
`latest-linux.yml`) and the installer's `.blockmap`. Nothing reads them yet; they are what an update of the
application will be offered from. See [Application updates](../design/game-updates.md) for the plan: full updates and content
patches on the desktop, a version check on the web, and the stores.

## See also

[Projects](projects.md) · [File formats](../reference/file-formats.md) · [Scene and app (scripting)](../scripting/scene-and-app.md) · [Loading screens (scripting)](../scripting/loading-screens.md) · [Application updates (plan)](../design/game-updates.md)
