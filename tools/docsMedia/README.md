# Docs media

Most screenshots and GIFs in `docs/media/` were taken in the **Valley** and **Dungeon** example projects, which
have since been retired from the gallery (the landscape, village, dungeon and fire shots). They were captured from
Studio and from Play on WebGPU, plus the Foliage and FX Creators. A retake today uses one of the gallery's current
examples (BIM Viewer, Scientific Visualization, Duskwell) or a project of your own.
This folder is the tool that takes them.

| File | What | Where it is used |
|---|---|---|
| `valley-hero.jpg` | The knight in the village, in Play | the website's social card (cleoengine.com reads it from here) |
| `dungeon-torches.jpg` | The Dungeon in Play | editor/rendering.md (the torches) |
| `editor-overview.jpg` | Studio with the Valley open | editor/interface.md |
| `landscape-editor.jpg` | Landscape mode | editor/terrain.md |
| `foliage-material.jpg` | A Valley grass material's foliage sections | editor/models-and-materials.md |
| `debug-views.jpg` | Final / Albedo / Normal / Cascades, 2×2 | editor/rendering.md |
| `creator-foliage.jpg` | The Foliage Creator on the Oak preset | creator/foliage.md |
| `foliage-walkthrough.gif` | The Creator's Walk-through on a grass patch | models-and-materials.md, creator/foliage.md |
| `creator-fx.jpg` | The FX Creator on the Campfire | creator/fx.md |
| `fx-campfire.gif` | The Campfire live in the viewport | creator/fx.md |
| `fx-region.jpg` | The simulation region selected, its face handles | creator/fx.md (Domain) |
| `fx-blood-spatter.gif`, `fx-mercury-splash.gif` | The liquid presets at half speed | creator/fx.md (Liquids) |
| `fx-water-splash.gif` | The water splash at half speed, into a water surface and onto solid ground, side by side | creator/fx.md (Splash source) |
| `fx-stage.jpg` | The Stage menu over the Campfire | creator/fx.md (Stage) |
| `fx-presets.jpg` | Six gas presets at their real sizes, captioned | creator/fx.md (Presets) |
| `fx-bake.jpg` | The Bake tab: the Campfire's flipbook and a spatter's floor decal | creator/fx.md (Bake) |
| `fx-creator-vs-engine-fire.gif`, `fx-creator-vs-engine-decal.gif` | The Valley's bonfire and blood spatter live in the Creator beside their bakes in the Valley | creator/fx.md (In the engine) |

`cleo-engine.png`, the banner at the top of docs/README.md, is not a capture: `python tools/buildReadmeBanner.py`
makes it from the glass logo and the Outfit font.

## Running it

```
npm run docs:media        # node tools/docsMedia/run.cjs
```

The script starts private editor (8090) and Creator (8091) dev servers. It never touches your own
8080/8081. It then opens Chrome with a profile of its own (`%TEMP%\cleo-docs-media-chrome`), drives the
page over the DevTools protocol, and listens on `127.0.0.1:8095`.

`DOCS_MEDIA_CHROME_ARGS` passes Chrome more flags, space-separated. `--disable-gpu-shader-disk-cache` makes every
shader compile cold, as on a first launch: Chrome's shader cache otherwise hides a compile stall from the second
run on.

| Endpoint | What it does |
|---|---|
| `POST /eval[?target=T]` | Runs the body in the page, with `prelude.js`'s helpers in scope. Returns the result as JSON. With `target`, in the other page whose URL contains `T` (the Play-in-window popup: `target=play.html`). |
| `POST /trace?seconds=S&out=F` | Traces the whole browser for `S` seconds, GPU process included, into `F` (Chrome's trace JSON, opens in Perfetto). A shader compile on WebGPU or ANGLE runs in the GPU process: JS timings read it as ~0 ms, the trace does not. |
| `POST /shot?out=F[&crop=x,y,w,h]` | Takes a page screenshot. |
| `POST /record?dir=D&seconds=S` | Records a screencast: JPEG frames plus `frames.json` (frame times). |
| `POST /canvas?out=F` | Reads the engine canvas at its full render size. Unreliable on WebGPU: see below. |
| `POST /click?x=X&y=Y` | A real left click at page pixel (X, Y). |
| `POST /move?x=X&y=Y` | A real pointer move to page pixel (X, Y), no button held: what a hover sees. |
| `POST /drag?x1=..&y1=..&x2=..&y2=..[&steps=N]` | A real left-button drag in `N` moves (12). |
| `POST /reload` | Reloads the page. The page never reloads on its own: the Vite client's socket drops its reload and update messages, so files changing under the dev servers (someone else at work) do not end a session. Reload to pick up a change. |
| `POST /quit` | Stops the dev servers, Chrome and the script. |

`encode.mjs` turns the captures into the final files:
- `gif <framesDir> <out.gif>` resamples a recording to a steady fps, then crops, scales and builds a two-pass palette (ffmpeg).
- `png` crops and scales.

The JPEGs were saved with Pillow at quality 88 and 1280 px wide.

## Taking the shots

1. **Install the example once** (its slug in `x.slug === '…'`, `bim` here). It persists in the capture profile:
   ```
   curl -X POST 127.0.0.1:8095/eval -d "localStorage.removeItem('cleo_renderer_backend');
     const ex = await import('/src/utils/examples.ts'); const e = (await ex.loadExampleIndex()).find(x => x.slug === 'bim');
     setTimeout(() => ex.importExample(e, undefined, true), 0)"
   ```
   Then wait for the boot to settle: `loadState()` in prelude.js lists the boot steps, and none is pending once it has.
2. **Clean editor views.** Turn the debug overlays off through `cleo_debug_visibility_v1` in localStorage (colliders, triggers, icons, grid), then reload.
3. **Editor shots** are page screenshots:
   - `lookAt(pos, target)`, `orbit(...)` and `groundAt(x, z)` place the Studio camera;
   - `press(...)` and `editorTab(...)` switch modes and tabs;
   - `openAsset(name)` opens a material or a scene;
   - `renderer().debugView` gives the channel views. Crop to the viewport, `321,100,879,548`.
4. **Gameplay shots and GIFs** follow the same steps each time:
   1. `click('Play')`, then wait about 15 s.
   2. `fullscreenViewport(true)` pins the viewport over the window, once per session.
   3. Move with `keyDown('KeyW')` / `key('Space')`.
   4. Take a `/shot` with `crop=0,60,1600,840`, or a `/record`.
5. **The Creator:** navigate the page to `/creator/`, then:
   1. Pick Tree ▸ Oak and zoom with wheel events on the canvas.
   2. For the GIF, pick Grass, turn on Walk-through, and tilt the orbit with a mouse drag.
   3. `/record` 8 s.
   4. Crop `281,110,980,546`.

6. **The FX Creator:** on `/creator/`, open the FX Creator. The Stage, the floor and the WebGPU switch persist in the capture profile.
   1. Stage menu: Wind off, Floor **Rocky trail 02**, Helpers off for the effect shots (on for `fx-region.jpg`).
   2. Pick presets with a real click on **Effect presets** and on the item (the menu ignores synthetic events).
   3. Place the camera through the workspace's orbit handle: find, through React's fibers from `#root`, the hook
      ref whose `current` has `frame` and `restore` (installOrbitCamera), then `frame({ target, distance, pitch, yaw })`.
      Mouse drags on the viewport capture the pointer and do not orbit predictably.
   4. Liquids at **0.5×** (the speed menu on the playback bar): restart (the playback bar's start-over button),
      `/record` 2–6 s, and crop to the viewport, `281,106,979,494`.
   5. The preset grid is six viewport crops after about 9 s each, composed and captioned with Pillow.
   6. The Bake shots: **Bake flipbook** (scroll it into view first), wait for the status line's `Baked:`,
      set **Output** to **Floor decal** for the spatter, and crop the right panel, `1261,70,339,810`.

7. **Creator vs engine, side by side:**
   1. **Creator side.** The effect's exact params: `normaliseFx({ ...preset.params, ...params, seed })`, from the
      preset and overrides the effect was made with, dispatched into the
      workspace's params state (the hook, found through React's fibers from `#root`, whose state has `medium`,
      `regionSize` and `blueCore`; `queue.dispatch(params)`). Frame with the orbit handle; `/record` 4 s.
   2. **Engine side.** Navigate to `/`, open a project holding the effect's latest bake, then
      `lookAt` the subject. Flipbook sprites animate in Studio; the bonfire's flames show there even though
      the application lights them only on a rest. For a decal, place the camera, press **Simulate** (it carries the
      Studio camera into the running scene, and scripts run), then
      `(await scene()).instantiate('Blood Drops', { position, rotation })` and `/record` at once.
   3. **Compose.** Pair the two recordings frame by frame by their `frames.json` times, each cropped to the
      subject, with a caption bar (Pillow), into a frames folder with its own `frames.json`, then `encode.mjs gif`
      at 10 fps and about 550 px wide (the rocky floors cost: the GIFs are about 3 MB).
   The water splash GIF is the same pairing, two Creator recordings with **Floor** set to Water surface and Solid.

## Known traps

- **Electron 31** (the desktop shell's) lost the WebGPU device as soon as the Valley (a 2 km landscape) entered Play: D3D12 `CreateCommittedResource` runs out of memory. Studio's **WebGL2** path does not compile the cloud shader (`u_volume` redefinition). Hence Chrome on WebGPU.
- Even in Chrome, a **scene that size is near the edge**. Three things lost the device or crashed the tab in the Valley:
  - resizing the viewport repeatedly;
  - setting the Time of Day to night in Play (it re-bakes the sky);
  - loading the Dungeon on top of a playing Valley (when the two were one project).

  Reload between sessions, and keep each session to one fullscreen resize. There is no night shot for that reason.
- A **page screenshot per frame** takes about 0.8 s at this size. GIFs come from `Page.startScreencast`, which runs at about 23 fps.
- Reading a **WebGPU canvas** with `toDataURL` comes back black unless it lands in the task that presented the frame. Page screenshots avoid this.
- **The Studio camera:** forward is +Z, yaw = `atan2(dx, dz)`, and +pitch looks down. A camera placed without `groundAt` can end up inside a hill.
- **The FX Creator's Night campsite** stage auto-exposes the sky to white; use Outdoor day or Sunset. The explosion presets fill their regions with dark smoke at preview resolution and are not shown.
