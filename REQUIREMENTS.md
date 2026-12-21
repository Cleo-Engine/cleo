# System requirements

What it takes to run Cleo on every platform: the engine, Cleo Studio, Cleo Creator, a published application (and what a
minimum-spec game needs), the multiplayer host, the Companion, and a development checkout.

Each section tells apart three kinds of statement:
- **Required:** what the code checks or cannot work without. Cleo stops, or the feature is unavailable, without it.
- **Measured:** numbers taken on one machine (see [How these were measured](#how-these-were-measured)). Yours will
  differ with the scene, the settings and the hardware.
- **Recommended:** guidance worked out from those measurements. Cleo does not check it.

The requirements below are for the current source, which runs the desktop app and desktop games on **Electron 45**
(Chromium 156, Node 24). Studio v1.2.2.1 and earlier ran on Electron 31.

Contents:

1. [At a glance](#1-at-a-glance)
2. [Graphics: what every part needs](#2-graphics-what-every-part-needs)
3. [Cleo Engine](#3-cleo-engine)
4. [Cleo Studio](#4-cleo-studio)
5. [Cleo Creator](#5-cleo-creator)
6. [Published games](#6-published-games)
7. [Multiplayer](#7-multiplayer)
8. [Cleo Companion](#8-cleo-companion)
9. [Developing Cleo from source](#9-developing-cleo-from-source)
10. [How these were measured](#how-these-were-measured)

---

## 1. At a glance

| | Windows | macOS | Linux | Browser (desktop) | Phones and tablets |
|---|---|---|---|---|---|
| **Studio, desktop app** | Windows 10 or 11, 64-bit (x64) | No app: use Studio in the browser | 64-bit (x86_64) AppImage | — | — |
| **Studio, in a browser** | Chrome or Edge recommended | Chrome or Edge recommended | Chrome or Edge recommended | Any with WebGPU or WebGL 2 | Not supported: built for keyboard and mouse |
| **Creator** | Inside Studio, or in a browser | In a browser | Inside Studio, or in a browser | Any with WebGPU or WebGL 2 | Not supported: built for keyboard and mouse |
| **Published web game** | Any current browser | Any current browser | Any current browser | Any with WebGPU or WebGL 2 | Yes, with on-screen touch controls |
| **Published desktop game** | Windows 10 or 11, 64-bit | macOS 13 or later, from the runnable folder | 64-bit AppImage | — | — |
| **Multiplayer host** | x64 | x64 or Apple silicon | x64 or arm64, glibc 2.38 or later | — | — |
| **Companion (AI agent)** | Windows, 64-bit | Not available | 64-bit AppImage | — | — |
| **Development checkout** | Node.js 22.12+ | Node.js 22.12+, Studio in a browser (the desktop app is not built there) | Node.js 22.12+, plus C++ build tools | — | — |

Everywhere, the one hard graphics requirement is a GPU and browser (or the desktop app) that give **WebGL 2 with
floating-point render targets**, or **WebGPU**. See [Graphics](#2-graphics-what-every-part-needs).

---

## 2. Graphics: what every part needs

The engine draws with **WebGPU** or **WebGL 2**, and everything Cleo makes runs on the engine: Studio, the Creator and
every published application.

### Required

- **WebGL 2 with `EXT_color_buffer_float`** (rendering into floating-point textures), or WebGPU.
  - Every frame, 2D included, is drawn into floating-point (HDR) buffers.
  - A WebGL 2 device without that extension stops the engine with *"Rendering to floating point textures is not
    supported on this platform"*.
  - A browser with no WebGL 2 at all stops it with *"WebGL context not available"*.
- **WebGPU is never required**, except by a game published with *WebGL 2 fallback* turned off (see
  [Published games](#6-published-games)).
  - When WebGPU is asked for and the browser, GPU or driver can't give it, the engine runs on WebGL 2 and logs why.
  - WebGPU needs a **secure context**: an `https://` page, `localhost`, or the desktop app. A page served over plain
    `http://` from another address runs on WebGL 2.
- **What the engine assumes and does not check:** 3 colour attachments (the G-buffer), 16 texture samplers per shader
  stage, textures at least 2048 px on a side (WebGL 2 guarantees all three), and 4 WebGPU bind groups (the WebGPU
  default).

### What each API changes

| | WebGPU | WebGL 2 |
|---|---|---|
| **Particles** | Simulated with compute shaders | Simulated in fragment shaders, over float textures |
| **Foliage culling** | On the GPU | On the CPU |
| **Creator: erosion, fluids, liquids** | Compute shaders | The same method on the CPU, in a worker: slower |
| **Shader compiles on Windows** | DXC, through Direct3D 12 | ANGLE, through Direct3D 11 |
| **Compressed textures** (a published application's, when it has them) | `texture-compression-bc`, `-etc2` and `-astc`, as the adapter offers | `WEBGL_compressed_texture_s3tc`, `EXT_texture_compression_bptc` and `_rgtc`, `WEBGL_compressed_texture_etc` and `_astc`, as present |
| **Optional extras** | `float32-filterable`, `timestamp-query`, `depth32float-stencil8` when the adapter has them | `OES_texture_float_linear`, anisotropic filtering, GPU timers and parallel shader compiles when present |

- **Without float filtering** (WebGL 2 with no `OES_texture_float_linear`, common on phones), the HDR buffers become
  8-bit. The game still runs, but bloom and tonemapping lose their headroom (light is clipped to 0–1).
- **Compressed textures are never required.** A published application ships its textures as KTX2 (Basis Universal) and
  converts each on load to a format the GPU samples, trying ASTC, BC7, ETC2, then BC1/BC3 (BC first on Linux).
  Desktops have BC, phones and Apple GPUs ASTC or ETC2. A GPU with none of these gets RGBA8, uncompressed, as every
  texture was before: the game draws the same, with 4 to 8 times the texture memory.
- **Which API runs first:** Studio and the Creator start on WebGL 2 until you choose WebGPU (in Studio: Options ▸
  Engine ▸ Renderer ▸ Graphics API; the Creator has its own switch). The choice belongs to the machine (each
  website, or the desktop app) and takes effect on the next reload. A published application uses the API its project
  picked.

### Per platform

| Platform | WebGPU | WebGL 2 |
|---|---|---|
| **Windows** | Direct3D 12 GPU and driver. Shaders compile with DXC: the desktop app and desktop games ship `dxcompiler.dll`, and every Windows build checks for it. | Direct3D 11 GPU (through ANGLE) |
| **macOS** | Metal GPU, in a browser that offers WebGPU | Any Mac a current browser supports |
| **Linux** | Vulkan GPU. Chromium turns WebGPU on for Linux GPUs a family at a time, so some still get WebGL 2. | A GPU and driver Chromium supports (OpenGL or Vulkan) |
| **Phones and tablets** | Where the mobile browser offers it | Needs float render targets; float filtering optional (see above) |

---

## 3. Cleo Engine

The engine (`src/`) is the runtime inside Studio, the Creator and every published application. It has no requirements of its
own beyond these:

- **Graphics:** see [section 2](#2-graphics-what-every-part-needs).
- **WebAssembly:** the Jolt (default) and Rapier physics backends are WebAssembly modules. Neither needs WebAssembly
  threads or SIMD. If a WebAssembly backend fails to load, the engine falls back to Cannon, which is plain JavaScript.
- **Web Workers (module workers):** physics runs in a worker by default.
  - On a single-core device, or without workers, it runs on the main thread instead.
  - In *Auto* mode it moves to the worker only on 4 or more cores.
- **Shared memory is optional.** With cross-origin isolation (`Cross-Origin-Opener-Policy: same-origin` and
  `Cross-Origin-Embedder-Policy: credentialless`), physics results come back through a `SharedArrayBuffer`. Without
  it they come back as messages, which work the same, a little later.
- **Memory:**
  - Jolt's WebAssembly heap is a fixed 128 MB, at most 16,384 bodies. A 2 km landscape scene uses about 36 MB of it.
  - Studio's textures, and a published application's left as images (UI images, the splash, colour-grading LUTs, any set to
    Compression Off), are uploaded uncompressed: width × height × 4 bytes, plus a third for their mipmaps.
  - A published application's other textures are block-compressed on the GPU: 1 byte a texel (BC7, ASTC 4×4) or half a byte
    (BC1, ETC2 RGB), plus a third for the mipmaps. They are streamed under a budget of 512 MB on desktops and 192 MB
    on phones and tablets (Renderer ▸ Texture budget), each read at the size it is drawn on screen.
  - Converting them takes a worker or two running the Basis Universal transcoder (about 1.5 MB, downloaded only by a
    game that has compressed textures).
- **Headless:** without a renderer, for project tests (`cleo/testing` in the project SDK), the engine runs in
  Node.js 22.12 or later.

---

## 4. Cleo Studio

### Desktop app

| | Windows | Linux | macOS |
|---|---|---|---|
| **OS** | Windows 10 or 11, 64-bit (x64) | A 64-bit (x86_64) distribution Chromium still supports. Google lists 64-bit Ubuntu 18.04+, Debian 10+, openSUSE 15.5+ and Fedora 39+ for Chrome. | No app: macOS builds stopped at v1.2.0.0. Use Studio in Chrome or Edge. |
| **Package** | Installer (`Cleo-Studio-Setup-<version>.exe`) | AppImage (`Cleo-Studio-<version>-x86_64.AppImage`) | — |
| **Download** | 209 MB (v1.2.3.0) | 254 MB (v1.2.3.0) | — |
| **Installed** | 717 MB (measured, Electron 45) | Not measured | — |
| **Notes** | Not code-signed, so SmartScreen asks before it runs. The install folder's path must be at most 100 characters. Arm64 (Windows on Arm) is not built. | Needs FUSE 2 (`libfuse2`), as every AppImage does. Runs as an X11 app (through XWayland on a Wayland desktop) so its title bar can move the window. Arm64 is not built. | — |

Both builds update themselves from GitHub Releases. The examples gallery downloads each example on demand:

| Example | Download |
|---|---|
| Duskwell (2D) | 0.3 MB |
| BIM Viewer | 10 MB |
| Scientific Visualization | 333 MB, 1.06 GB once installed (its twenty heart scans; its point cloud, 81 MB, and its captures, 18 and 24 MB, download as their scenes open) |

### In a browser

Studio is also a web app (studio.cleoengine.com, or `npm run studio:dev` from a checkout).

- **Browser:** any current desktop browser with WebGPU or WebGL 2 (see [section 2](#2-graphics-what-every-part-needs)).
  **Chrome or Edge are recommended**: they offer WebGPU, and some features below need them.
- **Storage:** projects are kept in the browser's site storage (IndexedDB). Clearing the site's data deletes them;
  export a project to keep a copy.
- **Pop-ups:** allow them for Studio, for Play in window and Play ▸ Multiplayer.

What a browser can't do, or needs a particular browser for:

| Feature | In a browser | Desktop app |
|---|---|---|
| Projects as folders on disk (git, VS Code) | No: browser storage | Yes |
| Publish ▸ Web | Downloads a `.zip` | Writes the folder |
| Publish ▸ Desktop, Desktop installer | No | Yes (installers need network access, to download Electron) |
| Script debugger, VS Code debugging | No: use the game window's F12 tools | Yes |
| Play ▸ Multiplayer | Needs `npm run host -- --dev` from a checkout | Starts its own host |
| Render Movie | Chrome or Edge (File System Access and WebCodecs), with the tab kept visible | Yes, in the background |
| AI agent | Chrome or Edge, with the [Companion](#8-cleo-companion). Not Safari. | Yes, with the Companion |
| Updates | Always the latest | Updates itself |

Render Movie also needs a video encoder for the chosen size and frame rate (H.264, HEVC, AV1 or VP9, with AAC or Opus
audio). PNG frames with WAV audio work everywhere.

### Hardware

Studio checks none of these. They are recommendations, worked out from the measurements below the table.

| | Minimum | Recommended for large 3D projects |
|---|---|---|
| **GPU** | WebGL 2 with float render targets (see [section 2](#2-graphics-what-every-part-needs)) | WebGPU-capable (Direct3D 12, Metal or Vulkan), 4 GB of video memory or more |
| **CPU** | 64-bit, 2 cores (physics moves to a worker only with 4 or more) | 4 cores or more |
| **Memory** | 8 GB | 16 GB |
| **Disk** | 1 GB for the app, plus your projects | SSD, with room for examples (up to about 1.1 GB each, unpacked) |

What Studio used, measured (packaged desktop app on Electron 45; RAM is the private memory Task Manager shows for its
processes, summed):

| Project open | API | RAM | Video memory | Opening it a second time |
|---|---|---|---|---|
| Duskwell (small 2D) | WebGPU | 0.6 GB | 0.2–0.5 GB | 3 s |
| Duskwell (small 2D) | WebGL 2 | 0.5 GB | 0.4–0.7 GB | 45 s |
| A 2 km landscape (terrain, foliage, water, GI) | WebGPU | 2.7 GB | 2.9–3.2 GB | 25 s |
| A 2 km landscape (terrain, foliage, water, GI) | WebGL 2 | 3.3–3.7 GB | 2.4–2.7 GB | 68 s |

Opening on WebGL 2 is slower because every shader program is linked before the scene shows. The first time a project
opens on WebGPU its shaders compile (the 2 km landscape: about 18 s); after that they come from the cache.

---

## 5. Cleo Creator

The procedural asset tool (World Creator and FX Creator).

- **Where it runs:** inside desktop Studio (it opens as a second window), in a browser at creator.cleoengine.com, or
  with `npm run creator:serve` (port 8081) from a checkout.
- **Requirements:** the same as Studio: the [graphics](#2-graphics-what-every-part-needs) and the
  [browser](#in-a-browser) rows above.
- **Nothing in the Creator needs WebGPU.**
  - Erosion and the fluid and liquid solvers run as compute shaders on WebGPU, and on WebGL 2 as the same method on
    the CPU, in a worker. That gives the same result, more slowly.
  - On the CPU the fluid solver is practical up to about 250,000 voxels.
- **Video reference import** needs WebCodecs video decoding, which current Chrome and Edge, and the desktop app,
  have.

---

## 6. Published games

### What a player needs

| | Web game | Desktop game |
|---|---|---|
| **Windows** | A current browser | Windows 10 or 11, 64-bit. The installer is built for the OS Studio publishes from: Windows x64. |
| **macOS** | A current browser | macOS 13 or later. There is no macOS installer: run the game's runnable folder with `npm install && npm start`. That needs Node.js 22.12 or later, and the first start downloads Electron's runtime (over 100 MB). |
| **Linux** | A current browser | A 64-bit AppImage, published from Linux Studio (same distributions as Studio's AppImage) |
| **Phones and tablets** | A mobile browser with WebGL 2 float render targets, or WebGPU. On-screen controls appear when the device reports touch. | — |
| **Graphics** | [Section 2](#2-graphics-what-every-part-needs) | [Section 2](#2-graphics-what-every-part-needs). On Windows, WebGPU shaders compile with DXC, which ships with the game. |

- **A game marked WebGPU-only** (Options ▸ Project ▸ Publishing ▸ *WebGL 2 fallback* off) needs WebGPU. Without
  it the game shows *"This game needs WebGPU…"*. With the fallback on (the default), it runs on WebGL 2 instead.
- **Hosting a web game:**
  - Serve it over HTTP. Opened from disk (`file://`) it explains that it can't run.
  - Use HTTPS (or `localhost`) for WebGPU.
  - The cross-origin isolation headers in the `_headers` file publish writes are optional.
  - Range requests are optional. With them, a game reads only what it needs of its data (`data.bin` and the
    pack files in `packs/`): each scene's meshes, textures and sounds as it loads, each compressed texture's small
    levels at start-up and its larger ones as they are needed. Without them it reads each pack file whole, the first
    time something in it is needed.
  - No file of a web build is larger than 24 MiB, so hosts that cap a file's size (Cloudflare Pages: 25 MiB) take it.
- **Browser APIs a game uses:** WebAssembly, module workers, `DecompressionStream` (terrain data), and the Gamepad,
  Pointer Lock, Fullscreen and Web Audio APIs where present. All current browsers have the first three; a missing
  gamepad, pointer-lock or fullscreen API only turns that input off.

Measured, a published desktop game on Electron 45 (the smoke-test games: one scene, a floor and a falling crate):

| Game | API | RAM | Download |
|---|---|---|---|
| 2D preset (Cannon) | WebGL 2 | 190 MB | 6.5 MB |
| 3D, Rapier | WebGL 2 | 240 MB | 15 MB |
| 3D, Jolt | WebGPU | 290 MB | 12 MB |

Real scenes add their textures, meshes and audio on top. The player streams its data and frees a scene's meshes,
textures and sounds when it leaves it.

### Making a minimum-spec game

To reach the oldest and weakest hardware a game can, publish it with:

- **WebGL 2 fallback on** (the default), so it runs where WebGPU doesn't.
- **The Low quality preset** (Renderer Settings; see [Quality presets](docs/studio/rendering.md#quality-presets)),
  which sets:
  - render scale 0.75;
  - no SSAO, SSIL, screen-space reflections, volumetric fog, bloom, motion blur or TAA (FXAA instead);
  - 1024 px shadows with 2 cascades.

  Cut further where the scene allows: GI volumes, clouds, water and foliage density are all costs a low-end GPU
  feels.
- **A 2D game on the Flat 2D pipeline** (the default for 2D scenes). It skips shadows, deferred lighting, the sky,
  fog, AO, reflections, TAA and motion blur. It still needs float render targets.
- **Only used shaders** on (the default), so a first launch compiles only what the game draws.
- **Compressed textures** (Compression on Auto, the default): a 2048 × 2048 texture costs about 5.6 MB of video
  memory with its mipmaps as BC7 or ASTC, and 2.8 MB as BC1 or ETC2, against 22 MB uncompressed. The Low preset reads
  every texture a level softer, and a lower **Texture budget** keeps phones within their memory.
- **Physics threading on Auto:** it uses a worker only on 4 or more cores.
- **Cannon physics for the smallest download:** it is plain JavaScript; Jolt adds 3.6 MB, Rapier 4.3 MB.
- **HTTPS hosting** for a web game, so a browser that has WebGPU can use it.

**Recommended** player hardware for such a game: a 64-bit, 2-core CPU, 4 GB of RAM, and any GPU with WebGL 2 float
render targets. The small games above used 190–290 MB in all, Electron included, which leaves a 4 GB machine room
for its OS. A 3D game at higher settings wants what Studio's [recommended column](#hardware) lists.

---

## 7. Multiplayer

### Host (`cleo-host`, or the container publish writes)

| | |
|---|---|
| **Runtime** | Node.js 22 or later, or the published container (`node:24-trixie-slim`) |
| **Platforms** | Windows x64; macOS x64 and Apple silicon; Linux x64 and arm64 |
| **Linux** | glibc 2.38 or later (for example Debian 13 or Ubuntu 24.04), for the prebuilt WebTransport module. `node:24-slim` is too old. |
| **Ports** | UDP 4433 (WebTransport) and TCP 4480 (WebSocket), open to players. TCP 4490 is the control port: keep it private. A public host also opens UDP 4433–4434 and TCP 443 (the gateway, with a real certificate). |
| **Capacity** | About one vCPU per running match; up to 16 players per match |

Desktop Studio starts a host for Play ▸ Multiplayer itself. In a browser, run `npm run host -- --dev` from a checkout.

### Players

- Players connect over **WebTransport** where the browser has it (tested on Chrome, Edge and Firefox). Otherwise, or
  when it fails or is not ready within 2.5 s, they connect over **WebSocket**: Safari before 26.4 (26.4 and later
  is untested), and networks that block UDP.
- Otherwise they need what any [published game](#what-a-player-needs) needs.

---

## 8. Cleo Companion

The tray app that runs Studio's AI agent (Claude Code in a terminal, with Cleo's tools) for the web and desktop
Studio.

| | |
|---|---|
| **Windows** | Windows 10 or 11, 64-bit: a one-click installer (121 MB). Not code-signed: SmartScreen asks. |
| **Linux** | A 64-bit AppImage (125 MB). Needs FUSE 2 (`libfuse2`). |
| **macOS** | Not available |
| **Also needs** | Claude Code installed (`claude` on the PATH). For web Studio, Chrome or Edge (Safari blocks the link). |
| **Port** | 47616, on `localhost` only |

---

## 9. Developing Cleo from source

### Tools

| | |
|---|---|
| **Node.js** | 22.12 or later (`.nvmrc` says 22; Electron 45 needs 22.12), with npm |
| **git** | Yes. Git LFS only for project folders you commit, not for this repository. |
| **Network** | `npm run examples:fetch` downloads the example data (about 1.1 GB) from GitHub releases. The first desktop run downloads Electron's runtime (about 160 MB). Game installers download Electron when they are built. |
| **Linux** | Python 3, `make` and a C++ compiler: `node-pty` (Studio's agent terminal, the MCP server, the Companion) has no Linux prebuilt and compiles on install |
| **Optional** | `gh` (or `GITHUB_TOKEN`) only to publish example data. Rust and the wasm target only to rebuild the GLSL/WGSL translator (its output is committed). |

### Disk

| | |
|---|---|
| `node_modules`, all installs (root, applications, desktop shell, Companion, MCP, host) | About 1.6 GB, of which the desktop shell's Electron is about 375 MB |
| Example data | About 1.1 GB |
| Builds (Studio, player, the desktop app) | Several hundred MB more |

### Ports in development

| Port | What |
|---|---|
| 8080 | Studio dev server |
| 8081 | Creator dev server |
| 4490 | Multiplayer dev host, HTTP control |
| 4433 (UDP) | Multiplayer dev host, WebTransport |
| 4480 | Multiplayer dev host, WebSocket |
| 47615 | The checkout's AI agent host |
| 47616 | The Companion |
| 9339 | VS Code debugging of a running game |

### Platforms

- **Windows and Linux:** everything, including `npm run desktop:dev` and building installers.
- **macOS:** Studio and the Creator in a browser. The desktop app has a macOS (dmg) build target and macOS code
  paths, but it is not built or tested.

### Project folders

What a desktop project folder needs on the machine:
- **Node.js 22.12 or later on the PATH**, to run the project's tests (`npm test`) and scripts. `npm run play` and
  `npm run debug` need no `npm install`, but drive a running desktop Studio.
- **git** to version the folder, and **Git LFS** for its binary assets (`git lfs install`, once per machine).

---

## How these were measured

All numbers marked *measured* came from one machine on 2026-12-01:

| | |
|---|---|
| **Machine** | Windows 11 (build 26200), AMD Ryzen 5 3400G (4 cores, 8 threads), 24 GB RAM |
| **GPU** | NVIDIA GeForce RTX 3060 (12 GB, driver 610.88) |
| **Software** | The packaged desktop app and desktop games on Electron 45.5.0 |
| **RAM** | Each process's private working set (the *Memory* column of Task Manager), summed over the app's processes, 15–25 s after the project or game was ready |
| **Video memory** | The change in the GPU's used memory across the launch (`nvidia-smi`). Other programs share the GPU, so treat these as approximate. |
| **Opening times** | The load's own log line, on the second start, with the GPU shader cache warm |

Download sizes come from the v1.2.3.0 release and the examples gallery. Game sizes come from the published-player
smoke test (`tools/playerSmoke.mjs`).
