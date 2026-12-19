# Cleo render targets, video playback and render/light layers: integration audit outside the renderer core

Scope: a read-only audit of `C:/Users/ariel/Desktop/cleo`, branch `development`, HEAD `98a94f41`. It covers the
working tree as it is, including the uncommitted edits to `applications/studio/src/player/boot.tsx`, `src/core/engine.ts`,
`src/graphics/renderer.ts`, `src/graphics/streaming/textureStreamer.ts` and `docs/studio/publishing.md`. Date
2026-12-18. The audit re-checks the earlier audit at `research_notes/Render targets for Cleo/cleo_integration_audit.md`
(2026-12-03, `922680cf`). `git rev-list --count 922680cf..HEAD` = **429** commits since then.

Citations are repo-relative `path:line` against the working tree; `renderer.ts` and `boot.tsx` line numbers are the
working tree's. Web sources are linked. Every "Inferences" bullet is my own reasoning.

**Change markers (one per finding):**
- **[unchanged]**: a claim of the 922680cf audit that still holds. Lines may have moved, and the new line is given.
- **[changed]**: a 922680cf claim that still exists but differs (how is stated).
- **[gone]**: a 922680cf claim whose code no longer exists.
- **[new]**: code that landed after 922680cf.
- **[pre]**: code that existed at 922680cf but that audit did not cover.

The renderer core (render graph, culling, lights, shadows, GPU upload, external textures) is another researcher's.
This audit touches it only where an integration point depends on it.

---

## 0. Re-verification of the 922680cf audit's claims

### Takeaway
Of 93 checked claims, about 75 still hold with moved lines. Fourteen changed, and one (the movie UI painter) is gone. No
render-target, video or layer feature landed in those 429 commits: `git log 922680cf..HEAD` shows no such commit. Five
changes matter most here:
- a world-UI "composite" path that uploads a page-drawn canvas into an engine `Texture` drawn by an in-scene sprite;
- the removal of `uiPaint.ts`;
- the `Game` to `App` rename;
- Data Bindings replacing node URL fields;
- KTX2 textures that are GPU-only by design and kept away from UI images.

### Cited Findings
Each row gives the claim, the old citation, the current one and its status. The 922680cf audit also cited memory notes
(icon chrome, inspector cards and others). Those notes are not in this machine's memory folder, which holds only
`netsync-naming.md` and `commit-no-coauthor.md`, so they are rechecked in code where possible (see §10).

| # | Claim (922680cf audit) | Then | Now | Status |
|---|---|---|---|---|
| 1 | `Material.textures` is `Map<slot,id>` | material.ts:693 | `src/graphics/material.ts:833` | [unchanged] |
| 2 | Docs: slot to TextureManager id | rendering.md:64 | `docs/scripting/rendering.md:71` | [unchanged] |
| 3 | PBR `has<Slot>` flags | material.ts:891 | `src/graphics/material.ts:1075` | [unchanged] |
| 4 | Shader branches on `hasBaseColorTexture` | pbrForward.wgsl:352 | `src/graphics/shaders/wgsl/chunks/pbrForward.wgsl:420` | [unchanged] |
| 5 | Studio slot editor writes `textures.set` + `has` flag | studio TextureInspector.tsx:13-27 | `applications/app-kit/src/materials/editor/TextureInspector.tsx:18-22`; the Studio file is now a re-export (`.../propertyEditors/TextureInspector.tsx:1-2`) | [changed] moved to app-kit, shared with Creator |
| 6 | `materialGroup` / `terrainGroup` / `customGroup` bind ids at draw time | bindGroups.ts:247/361/327 | `src/graphics/render/bindGroups.ts:294/419/397` | [unchanged] |
| 7 | Particles call `getTexture(id)` at draw | particleRenderer.ts:1302 | `src/graphics/particles/particleRenderer.ts:1317` | [unchanged] |
| 8 | A Texture has "no id of its own" and one is handed out lazily | bindGroups.ts:233 | `src/graphics/render/bindGroups.ts:277` ("handed out lazily and remembered weakly") | [unchanged] |
| 9 | `generation` bumps only on handle replace | resources.ts:92 | `src/graphics/rhi/resources.ts:108` | [unchanged] |
| 10 | `u_sceneColor` / `u_sceneDepth` frame-owned | bindGroups.ts:338 | `bindGroups.ts:393` | [unchanged] |
| 11 | `u_screenTexture` (linear HDR) | customShaders.ts:756 | `src/graphics/systems/customShaders.ts:772` | [unchanged] |
| 12 | Panorama cube cache keyed by Texture identity | panoramaCubes.ts:73,97 | `src/graphics/render/panoramaCubes.ts:73,98` | [unchanged] |
| 13 | `toLinear = pow(c, 2.2)` | tonemap.wgsl:5-28 | `src/graphics/shaders/wgsl/chunks/tonemap.wgsl:10-12` | [unchanged] |
| 14 | `albedo *= toLinear(texel.rgb)` | pbrForward.wgsl:359 | `pbrForward.wgsl:427` | [unchanged] |
| 15 | No sRGB format: "unconditional `pow(rgb, 2.2)`" | textureAssets.ts:71-78 | `applications/studio/src/utils/textureAssets.ts:77` | [unchanged] |
| 16 | `u_envMapLinear` precedent | blinnPhongForward.wgsl:83 | `.../blinnPhongForward.wgsl:132` | [unchanged] |
| 17 | TexturePacker `dilate:` key, `__packed__` ids | texturePacker.ts:204,54 | `src/graphics/systems/texturePacker.ts:241,55` | [unchanged] |
| 18 | Pipeline key includes attachment formats (`_formatKey`) | pipelineCache.ts:398 | `src/graphics/render/pipelineCache.ts:429` | [unchanged] |
| 19 | Sampler state on Texture (`_samplingDescriptor`) | texture.ts:227 | `src/graphics/texture.ts:247` | [unchanged] |
| 20 | `floatUsable` downgrade | textureFormat.ts:50 | `src/graphics/rhi/textureFormat.ts:51` | [unchanged] |
| 21 | `Texture.downgraded` | texture.ts:251 | `texture.ts:280` | [unchanged] |
| 22 | `Texture._gpu: RhiTexture` | texture.ts:121 | `texture.ts:140` | [unchanged] |
| 23 | Colour textures carry COPY_SRC ("can be read back") | texture.ts:194 | `texture.ts:229` | [unchanged] |
| 24 | "A null upload is a render target" | texture.ts:281 | `texture.ts:411` | [unchanged] |
| 25 | `uploadSource(TexImageSource, w, h)` | texture.ts:333 | `texture.ts:463-472` | [unchanged] |
| 26 | `createCubemapTarget`, `generateMipmaps` | texture.ts:377/479 | `texture.ts:507/609` | [unchanged] |
| 27 | `Framebuffer._colors` recreated on resize | framebuffer.ts:21 | `src/graphics/framebuffer.ts:25` | [unchanged] |
| 28 | TextureManager `addTexture` / `clearExcept` | textureManager.ts:59/499 | `src/graphics/systems/textureManager.ts:85/733` | [unchanged]; plus [new] `setRetention` :124, `addStreamedTexture` :239, `ensureImage` :491 |
| 29 | Built-in sprites never in the TextureManager | builtinSprites.ts:4-22 | `src/graphics/particles/builtinSprites.ts:5-19` | [unchanged] |
| 30 | CameraNode `_active` defaults true | cameraNode.ts:68 | `src/core/scene/nodes/cameraNode.ts:68` | [unchanged] |
| 31 | Camera serialize omits defaults ("shows up dirty") | cameraNode.ts:77-132 | `cameraNode.ts:125` | [unchanged] |
| 32 | `declareProperties(CameraNode, 'Camera', …)` | cameras.ts:21 | `src/properties/cameras.ts:21` | [unchanged] |
| 33 | `activeCamera` = pin, else first active in BFS | scene.ts:1626-1643 | `src/core/scene/scene.ts:1880-1892` | [unchanged] |
| 34 | `setActiveCamera` used by Studio's viewport | scene.ts:1645 | `scene.ts:1895` | [unchanged] |
| 35 | Stills pin a camera | renderStill.ts:154 | `src/sequencer/movie/renderStill.ts:175` | [unchanged] |
| 36 | `_cameras` membership by instanceof (`[K.CAMERA, CameraNode]`) | scene.ts:253-268 | `scene.ts:254-258` | [unchanged] |
| 37 | Kind bitmask full (UI_ROOT = 2^30) | sceneKinds.ts:1-12 | `src/core/scene/sceneKinds.ts:4-10` | [unchanged] |
| 38 | "31 bits are all taken": node-type ladder | scene.ts:303 | `scene.ts:318`, ladder `:1508-1522` | [unchanged] |
| 39 | Uninstalled feature node parses as plain Node | parseNodeJson.ts:39-89 | `src/core/scene/nodes/parseNodeJson.ts:29,82` | [unchanged] |
| 40 | Decals catalog entry | catalog.ts:125-131 | `src/modules/catalog.ts:135-141` | [unchanged] |
| 41 | Decals module `reg.nodeType('decal')` | decals/index.ts:1-22 | `src/modules/decals/index.ts:16` | [unchanged] |
| 42 | `focusTargetId` + handle | cameraNode.ts:46-55 | `cameraNode.ts:49` | [unchanged] |
| 43 | `NODE_REF_KEYS` in nodeJson.ts | nodeJson.ts:30-62 | moved to `src/core/scene/nodeRefs.ts:11-14` (adds `hitchTarget`, `connectedId`); `remapNodeRefs` delegates to `rewriteNodeTreeRefs` (`src/core/scene/nodeJson.ts:40-42`) | [changed] |
| 44 | `Node.isEditorOwned` | node.ts:1392 | `src/core/scene/nodes/node.ts:1451` | [unchanged] |
| 45 | `AssetKind` union (23 kinds) | vfs.ts:31-32 | `applications/studio/src/utils/vfs.ts:37-39`, now with `spriteAnim`, `landscapeGeometry`, `face`, `spriteEffect`, `motionDatabase`, `pointCloud`, `splats`, `volumeScan` | [changed] |
| 46 | `TextureAsset` record | textureAssets.ts:82-107 | `textureAssets.ts:90` (`export type`) | [unchanged] |
| 47 | `TextureSource` has `{kind:'runtime'}` | textureAssets.ts:13-28 | `textureAssets.ts:16-30` | [unchanged] |
| 48 | The reconciler mints `runtime` for byte-less textures | textureAssets.ts:317-343 | `textureAssets.ts:341-358`; a `runtime` record whose texture now has bytes is upgraded to `image` (:291-295, :341-343) | [changed] (upgrade path) |
| 49 | `isUserTexture` excludes `__editor__`, `__debug__`, derived, LOD, `Null` | VfsContext.tsx:30-31 | `applications/studio/src/features/assets/VfsContext.tsx:32-34` now also `__uiComposite:` (vs `922680cf:VfsContext.tsx:30-31`) | [changed] |
| 50 | assetEdges texture arm | assetEdges.ts:312 | `applications/studio/src/utils/assetEdges.ts:355` | [unchanged] |
| 51 | Cover capture becomes an asset | coverCapture.ts:95 | same | [unchanged] |
| 52 | Bundle `reconcileTextureAssets` | bundle.ts:90 | `applications/studio/src/utils/bundle.ts:109` | [unchanged] |
| 53 | UI family = 11 types | nodeType.ts:16-25 | `src/core/scene/nodes/nodeType.ts:17-24`: 15 types (`uiList`, `uiProgressBar`, `uiSlider`, `uiToggle`, `uiTextInput`, `uiKeyCapture`…). `docs/reference/node-types.md:23-24` still says "eleven" | [changed] |
| 54 | Catalog `gameUi` | catalog.ts:235-237 | `src/modules/catalog.ts:261-265` (label now "UI") | [changed] |
| 55 | `UIImageNode.textureId` references the texture store | uiContent.ts:84-117 | `src/core/scene/nodes/ui/uiContent.ts:197-234` (adds nine-slice `slice`) | [unchanged] |
| 56 | Declared `textureId` row | ui.ts:97 | `src/properties/ui.ts:176` | [unchanged] |
| 57 | `textureSrc(id)` = `texture.data.src` | uiSync.ts:41-55 | `applications/studio/src/features/gameUi/uiSync.ts:137-145`; a `released` texture triggers `ensureImage` | [changed] (retention) |
| 58 | `<img ref={imageRef}>` | UILayer.tsx:147 | `applications/studio/src/features/gameUi/UILayer.tsx:203` | [unchanged] |
| 59 | Movie path paints UI in `uiPaint.ts` | uiPaint.ts:244-262 | file deleted in `6a081b86` (2026-12-07): "movies and agent captures draw the game UI with the page itself, and the second painter is gone" → `uiElementCapture.ts` | [gone] |
| 60 | `Scene._solveUI()` in update | scene.ts:1023 | `scene.ts:1102,1263` | [unchanged] |
| 61 | One WebGPU canvas context | webgpuDevice.ts:1988 | `src/graphics/rhi/webgpu/webgpuDevice.ts:2044` | [unchanged] |
| 62 | `readPixels(...) : Promise<Uint8Array>` | device.ts:350-361 | `src/graphics/rhi/device.ts:387-388` | [unchanged] |
| 63 | readPixels invalid against float target | capture.ts:64 | same | [unchanged] |
| 64 | Publish collects `ui.textureId` explicitly | references.ts:152-154 | `applications/studio/src/utils/references.ts:178-180` | [unchanged] |
| 65 | `Game` facade guards headless | src/core/game.ts:280-300 | file gone; `src/core/app.ts:435-438` (`App`, renamed in `5ee0efcb` 2026-12-16) | [changed] renamed |
| 66 | `AssetFieldKind` material/texture/sound/tileset | types.ts:23-29 | `src/core/properties/types.ts:28-30` (+`spriteEffect`) | [changed] |
| 67 | `registerAssetResolver('texture', …)` | assetKinds.ts:1-25 | `src/core/properties/assetKinds.ts:23` | [unchanged] |
| 68 | `renderer.screenshot` deprecated | renderer.ts:1479-1491 | `src/graphics/renderer.ts:1629-1633` | [unchanged] |
| 69 | `findNode` etc. docs | node-api.md:97 | `docs/scripting/node-api.md:100` | [unchanged] |
| 70 | CameraEditor = Collapsable + DeclaredSections | CameraEditor.tsx:38 | `.../propertyEditors/CameraEditor.tsx:54` | [unchanged] |
| 71 | LightProbe live preview | LightProbeEditor.tsx:21 | `LightProbeEditor.tsx:30` | [unchanged] |
| 72 | `ensureCameraGizmo` builds a solid body; its comment says "wireframe" | editorHelpers.ts:597-623 | `applications/studio/src/utils/editorHelpers.ts:616-640` (comment unchanged at :616) | [unchanged] |
| 73 | Gizmo attached by `instanceof CameraNode` | editorHelpers.ts:1725 | `editorHelpers.ts:2059-2064` | [unchanged] |
| 74 | TextureSlotPicker lists all ids minus Null/`__editor__`/`__debug__`/derived | TextureSlotPicker.tsx:12-27 | `applications/app-kit/src/materials/editor/TextureSlotPicker.tsx:24-27` (the Studio file is a re-export). It does NOT exclude `__uiComposite:` ids | [changed] moved |
| 75 | Panes: 7 presets only | studio paneState.ts:12 | `applications/app-kit/src/viewportPanes/paneState.ts:11`; Studio's `paneState.ts:1-35` wraps it | [changed] moved; still presets only |
| 76 | `setViewLayout` accepts any CameraNode | renderer.ts:1859 | `renderer.ts:2044` | [unchanged] |
| 77 | Add catalog cameras | addCatalog.ts:190 | `applications/studio/src/features/sceneInspector/addCatalog.ts` (camera entries ~:179) | [unchanged] |
| 78 | `collectPublishedTextureIds` | references.ts:134-181 | `references.ts:156-200` | [unchanged] |
| 79 | `serializeTextureBytes` | buildMultiSceneGameData.ts:203 | `.../publish/buildMultiSceneGameData.ts:243` | [unchanged] |
| 80 | Byte-less texture skipped silently | textureManager.ts:436 | `textureManager.ts:647` ("data-backed texture … nothing to embed") | [unchanged] |
| 81 | Player contract = 64 | playerContract.json:2 | **104** (`applications/studio/src/features/publish/playerContract.json:2`) | [changed] |
| 82 | Contract bump doc | pack.ts:35-45 | `applications/studio/src/features/publish/pack.ts:62-72` | [unchanged] |
| 83 | `programUsage` switches on node type | programUsage.ts:134 | `src/graphics/programUsage.ts:257` | [unchanged] |
| 84 | `prepareShaders` sweep | renderer.ts:996 | `renderer.ts:1120` | [unchanged] |
| 85 | `_renderPreviews` | renderer.ts:1940 | `renderer.ts:2134` | [unchanged] |
| 86 | `_withPreviewState` | renderer.ts:2039 | `renderer.ts:2188` | [unchanged] |
| 87 | Pane FBO 8-bit, `depth:false` | renderer.ts:1927 | `renderer.ts:2109-2113` | [unchanged] |
| 88 | `screenshotOffscreen` | capture.ts:89 | `src/graphics/render/capture.ts:95` | [unchanged] |
| 89 | Refused mid-movie ("square retarget") | renderer.ts:1488 | `renderer.ts:1641` | [unchanged] |
| 90 | `captureStill` uses `beginMovie` | renderStill.ts:96 | `renderStill.ts:155` | [unchanged] |
| 91 | `pixelUpscale` | programUsage.ts:166 | `programUsage.ts:255` | [unchanged] |
| 92 | Prior gap: player `ui-host` | — | `applications/studio/src/player/uiHost.tsx:5-15`: a `ui-host` part of the player; React `UILayer` mounted `interactive` | answered |
| 93 | Prior gap: whether a script can reach the renderer in the player | — | Still only via `App`; `App.getRenderSettings` guards headless (`src/core/app.ts:435-438`) | unchanged |

Change commits that matter, all after 922680cf (checked with `git merge-base --is-ancestor`):

| Commit | Date | Change |
|---|---|---|
| `23ed1fc9` | 2026-12-07 | world UI depth composite |
| `6a081b86` | 2026-12-07 | uiPaint removed |
| `9d2cfa22` | 2026-12-07 | composite textures kept out of project textures |
| `5ee0efcb` | 2026-12-16 | Game to App |
| `1d08c57d` | 2026-12-16 | scans as assets and nodes |
| `212804e6` | 2026-12-16 | embedding |
| `55886134` | 2026-12-17 | node URL fields retired for Data Bindings, contract 100 |
| `315dcf75` | 2026-12-18 | KTX2 publish, contract 104 |

### Inferences
- The 922680cf recommendations still apply:
  - a render target registered under a stable id in the TextureManager;
  - an id-prefix predicate kept out of `isUserTexture`, the picker and publish;
  - no `CameraNode` subclass for captures;
  - LDR-first output.

  The new `__uiComposite:` handling shows that the codebase already takes this prefix route for engine-made runtime
  textures (VfsContext.tsx:29-34). The picker was not updated alongside it (row 74), which shows how easily one filter
  gets missed.
- The world-UI composite (§1) is a working precedent: a `TexImageSource` is uploaded into a `Texture` by id
  (`uploadSource`) and drawn by a scene node, inside the frame, depth-tested. A video texture can reuse the same shape.

### Gaps
- Renderer-core claims (materials, bind groups, shader decode sites) were re-located by fragment grep, not re-read in
  depth. That is the renderer researcher's re-check.

---

## 1. UI: how screen UI and world-space UI render, and where video or a render target fits

### Takeaway
All game UI is DOM. Screen roots are positioned divs. World roots are either billboards (`scale()` at a projected
anchor) or flat panels (one CSS `matrix3d` homography). Both always draw over the canvas, except a world panel with
**Hidden by the world** (`depthComposite`), whose elements are cloned into an HTML-in-Canvas canvas, drawn with
`drawElementImage`, and uploaded into an engine `Texture` shown by a depth-tested in-scene sprite.

How each kind of video fits:
- A DOM `<video>` works for screen UI and non-composited world panels.
- A depth-composited panel cannot show a playing video through its capture path. That path clones elements, re-captures
  only on change, and HTML-in-Canvas excludes cross-origin content and video controls.
- A render target in a `uiImage` renders blank: `uiImage` still paints a DOM `<img>` from the decoded image's `src`.

### Cited Findings
**Screen and world roots (DOM)**
- `UIRootNode` holds `_space: 'screen'|'world'` (`src/core/scene/nodes/ui/uiRoot.ts:31`), `_billboard = true` (:42) and
  `_depthComposite = false` (:45). `wantsComposite` = world space, depthComposite on and not clamped to the screen
  (:180) **[new]** (`23ed1fc9`).
- A non-billboard world root solves a homography of its four projected corners: `this._planeMatrix = quadHomography(corners, w, h)`
  (`uiRoot.ts:432-461`, :450; `src/core/uiLayout.ts:496`). The DOM applies it as `style.transform = \`matrix3d(...)\``
  with left/top 0 (`applications/studio/src/features/gameUi/uiSync.ts:370-377`). A billboard uses
  `scale(scaleFactor)` at its origin (:378-381) **[pre]**.
- World roots are solved only against the **active camera**: `const camera = this.activeCamera?.camera`
  (`src/core/scene/scene.ts:1271-1279`) **[pre]**.
- Docs: **Billboard** "Off, it lies in its node's plane". **Hidden by the world** "drawn into the application's frame
  … Needs a page that can draw its own elements: Studio's desktop app and a desktop application turn that on; in a
  browser that cannot … it draws over the frame as before" (`docs/studio/ui.md:31-32`). Declared rows are `space`,
  `billboard` and `depthComposite` (label "Hidden by the world") (`src/properties/ui.ts:123,132,136`) **[new]**.

**Depth-composited world panels (HTML-in-Canvas)**
- Studio side (`applications/studio/src/features/gameUi/uiComposite.ts`, header :5-11) **[new]**:
  - `stepComposites` runs once per frame after the layer's writes (:100).
  - Each composited root gets a `<canvas layoutsubtree>` on the page, clipped to nothing (:53-63).
  - A **clone** of the panel's box is made by `copyOf` → `box.cloneNode(true)`, inert, ids stripped (:67-84).
  - Last frame's copy is drawn with `drawElementImage(cap.copy, 0, 0)` and handed to the engine with
    `_uploadComposite(cap.canvas, w, h)` (:111-118).
  - A fresh copy is taken **only** when the root's elements changed or its on-screen density step changed:
    `if (!changed.has(id) && cap.copy && density === cap.density) continue` (:120).
  - The canvas is capped at 2048 px (:124). Density comes in half steps "so a moving camera re-draws rarely" (:44-47).
- `uiSync.ts` builds `changedRoots` only from authored or layout changes (`:832-839`) and calls `stepComposites` at
  `:869`. A composited root's DOM gets `opacity: 0` but stays for pointer and focus (`:407-409`).
- Engine side: `UICompositeSprite extends SpriteNode`, named `__editor__uiComposite`, built with
  `Sprite.fromTexture(textureId, { transparent: true, side: 'double', exposureWeight: 0 })` and marked editor-owned
  (`src/core/scene/nodes/ui/uiComposite.ts:17-30`).
- `createComposite` makes `new Texture({ mipMap: false, wrapping: 'clamp' })` and registers it as
  `__uiComposite:${root.id}:${serial}` (`uiComposite.ts:45-54`). `_uploadComposite` calls
  `this._composite.texture.uploadSource(source, width, height)` (`uiRoot.ts:188-192`). The quad is laid exactly over the
  panel: the world plane for a flat panel, unprojected screen corners at the anchor's depth for a billboard
  (`uiRoot.ts:472-500`) **[new]**.
- `isUserTexture` excludes `__uiComposite:` ids, so Studio mints no texture record for them
  (`applications/studio/src/features/assets/VfsContext.tsx:29-34`) **[changed]**. The texture picker does not exclude
  them (`applications/app-kit/src/materials/editor/TextureSlotPicker.tsx:24-27`) **[changed]**.
- Supported where `'drawElementImage' in CanvasRenderingContext2D.prototype`
  (`applications/studio/src/features/gameUi/uiElementCapture.ts:19-21`). Electron turns it on with
  `app.commandLine.appendSwitch('enable-blink-features', 'CanvasDrawElement')`: Studio at
  `applications/app-kit/desktop/main.js:28-31`, published desktop apps at
  `applications/app-kit/desktop/gameTemplates.js:21-24` **[new]**.
- The probe notes from Electron 45 (2026-12-07):
  - "the element must be a DIRECT child of the canvas drawing it";
  - "the canvas must be rendered on the page";
  - "a new child can be drawn one animation frame later";
  - "a draw costs well under a millisecond after the first" (`uiElementCapture.ts:7-11`) **[new]**.
- The WICG explainer says painting "must not reveal any security- or privacy-sensitive information". It lists
  cross-origin content ("cross-origin content in them would not [paint]") and "Captions and video controls" as
  excluded. It does not describe how `<video>` is drawn. A `paint` event fires "if an element's snapshot would be drawn
  differently" — [WICG html-in-canvas](https://github.com/WICG/html-in-canvas).

**Movie and agent capture of UI (replacing uiPaint)**
- `drawUILayerOver` clones the whole UI layer (`layer.cloneNode(true)`) into the capture canvas. It awaits
  `img.decode()` for `<img>` elements only, retries for up to 4 animation frames, then draws over the frame
  (`uiElementCapture.ts:47-88`, :62, :69). It is used per movie frame (`.../sequencer/movie/runMovie.ts:127`), by agent
  shots (`applications/studio/src/features/agentBridge/shots.ts:11,24`) and by player captures
  (`applications/studio/src/player/session.tsx:343`) **[new]** (`6a081b86`; `uiPaint.ts` **[gone]**).

**uiImage and render targets**
- `textureSrc(id)` returns `texture.data.src` if `data` is an `HTMLImageElement`, else `''`. A `released` texture is
  re-decoded through `ensureImage` (`uiSync.ts:137-145`) **[changed]**.
- `uiImage` writes that string into `<img src>`, or into a CSS `url()` for tile, region or nine-slice
  (`uiSync.ts:471-488`), on the element `<img ref={imageRef} alt='' draggable={false} />` (`UILayer.tsx:203`)
  **[unchanged]**.
- KTX2 publish keeps any texture a UI image shows as an image: "one a UI image node shows (the player shows it as an
  <img>)" (`applications/studio/src/features/publish/ktx2Textures.ts:6-7`, `planKtx2` :161;
  `.../publish/uiTextureIds.ts:1-2`) **[new]** (`315dcf75`). The codebase thus treats "GPU-only texture in a
  `uiImage` = blank" as a known constraint.
- The player mounts the same `UILayer` with `interactive` as the `ui-host` part
  (`applications/studio/src/player/uiHost.tsx:5-15`) **[pre]**.
- `UIImageNode`: `textureId` "references the engine's texture store, never a raw URL or data URI", plus `fit`,
  `uvRect` and `slice` (`src/core/scene/nodes/ui/uiContent.ts:197-234`) **[unchanged]**.

### Inferences
**Screen UI.** A DOM `<video>` is the cheapest correct path. Video can be a `uiImage` source mode, or a new `uiVideo`
node that renders a `<video>` in the UI node box (UILayer + uiSync). It gets CSS `object-fit`, z-order, opacity, clip
and pointer behaviour for free, and the browser decodes and composites it, often as a hardware overlay. No GPU upload
is needed. Its sound needs `createMediaElementSource` into Cleo's mixer (§2). A new node type needs `nodeType.ts`
`UI_NODE_TYPES`, catalog `gameUi.nodeTypes`, a declared row set (`src/properties/ui.ts`), `UILayer`/`uiSync` cases and
the publish walkers (references.ts, uiTextureIds.ts).

**Flat world panel (matrix3d, not composited).** A `<video>` inside it is transformed with the panel, so it works. It
always draws over the 3D scene, and only for the active camera (scene.ts:1271), so it never appears in other cameras,
viewport panes or render targets.

**Depth-composited world panel.** The current capture cannot carry a playing video:
1. `copyOf` uses `cloneNode`. A cloned `<video>` copies attributes but not playback state, decoded frames, or a
   `srcObject` (a property, not an attribute), so a camera stream clones empty. This is DOM behaviour, not tested here.
2. Copies are re-taken only on authored or layout change (uiComposite.ts:120). A video changes every frame, which would
   mean a full clone, layout, paint and upload of the whole panel per frame.
3. HTML-in-Canvas excludes cross-origin content and video controls.

The natural design reuses the composite **sprite** but feeds it the video frame directly:
`texture.uploadSource(videoElement or VideoFrame)`. The video becomes its own in-scene quad (UICompositeSprite-like, or
a SpriteNode or a material slot) laid over the video element's rectangle inside the panel, with the panel picture
around it. Per-frame cost is then one external-image upload per video (renderer researcher), not a DOM capture.

**In-scene surfaces (TV screen, billboard).** Use a texture id in a material slot or a SpriteNode. That is the render
target path of §0, with a "video" texture source kind. The colour-space caveat of the prior audit applies: video frames
are sRGB-encoded, so the existing `toLinear` decode is correct for 8-bit video (inference).

**Render target in a uiImage.** It stays blank until one of these exists:
- an in-canvas UI image path;
- a second presentation surface (the RHI has one canvas context, webgpuDevice.ts:2044);
- readback to a blob or ImageBitmap URL.

The composite path suggests a fourth option: draw a render target behind a world panel as an in-scene quad. For
screen-space HUD minimaps, an overlay quad drawn by the renderer at the uiImage's solved rect remains the cheapest. It
cannot sit under DOM elements.

**Movies and agent shots.** `drawUILayerOver` clones the layer, so any screen-UI `<video>` would probably show blank or
its first frame in rendered movies. A movie needs the video drawn into the frame by the engine, or the live frame
painted into the clone's canvas.

**Cleanup.** The picker should exclude `__uiComposite:`, and a future `__video:`/`__rt:` prefix, the same way
`isUserTexture` does.

### Gaps
- Not probed: whether Chromium's `drawElementImage` paints the current frame of a **live, same-origin** `<video>` that
  is a direct child of the `layoutsubtree` canvas, and at what cost. The explainer is silent; a probe like the 2026-12-07
  one is needed.
- Not checked: how `UILayer` stacks over split viewport panes (UI only over the main view?).

---

## 2. Audio: getting a video's sound into Cleo's mixer, clocks, pause, captions, autoplay

### Takeaway
Cleo plays all sound through **Howler** on its **single** Web Audio context. Each sample's voices go through a per-voice
chain and an effect rack into a mixer bus graph (`MixerGraph`), which ends at Howler's master gain. There is **no**
`createMediaElementSource` or `createMediaStreamSource` anywhere in `src/`.

A video's sound fits as a non-Howl source wired into a bus input, or into a sample's rack via `Sound.inputNode`, which
music stems already use. Spatial sound needs its own `PannerNode` built from `SpatialSettings`.

Pause has two meanings:
- engine pause = `Howler.mute`;
- app pause = pause voices on buses with `pausesWithGame`.

The audio listener follows the active camera. Captions are a script-fed store. Autoplay is left to Howler's unlock and
to Electron's default policy.

### Cited Findings
**One context, one manager**
- `AudioManager` is "the audio stack's single entry point", shaped like TextureManager
  (`src/audio/audioManager.ts:24-35`).
- It disables Howler auto-suspend (music on its own buffer sources would stop the clock), and sets
  `_mobileUnloaded = true` so "Cleo keeps the one context for the whole session" (`audioManager.ts:64-75`) **[pre]**.
- A `Sound` is a Howl with `html5: false` ("Web Audio, not an <audio> element: the rack, the buses and the spatial
  panner all need a … handle") (`src/audio/sound.ts:153-160`). Voices are routed on `play` (:174).
- `Sound.inputNode`: "Where audio enters this sample's effect rack, and so its bus: for a source the sample does not
  play itself (a music stem on the sample's own buffer)" (`sound.ts:192-198`).
- Music builds its own `createBufferSource()` → gain → input (`src/audio/music/musicPlayer.ts:304-308,486-490`)
  **[pre]**.
- Voice chain: "howler voice (_node) -> trim -> [occlusion low-pass -> occlusion gain] -> rack.input"
  (`src/audio/voiceChain.ts:3-12`) **[pre]**.
- Mixer graph, one builder for live and offline: "input -> [environment] -> rack -> duck -> level -> parent.input
  (master: -> destination)", with sends and analysers (`src/audio/mixerGraph.ts:5-20`, BusNodes :23-46).
- `Mixer.inputFor(bus)` returns the bus input node, with unknown buses going to SFX, or null without Web Audio
  (`src/audio/buses.ts:405-412`) **[pre]**.
- Bus config has `pausesWithGame: boolean` (`src/audio/mixerConfig.ts:32-48`). The default buses are `master`,
  `music`, `sfx` (send to environment), `ui`, `voice` and the `environment` aux, with voice ducking music
  (`mixerConfig.ts:137-152`) **[pre]**.
- Spatial voices use Howler's panner (`sound.ts:435`). The offline mix builds its own
  `ctx.createPanner()` from `SpatialSettings` (HRTF, distanceModel, refDistance, rolloff) (`src/audio/movieAudio.ts:752-757`;
  settings `src/audio/soundSettings.ts:375-396`) **[pre]**.
- Grep for `createMediaElementSource|createMediaStreamSource|HTMLVideoElement|new Audio(` finds nothing in
  `src/`. Hits are only in Creator (`faceTracker.ts`, `liveFace.ts`, `cameraRecord.ts`, `CameraRecorder.tsx`,
  `FacePicture.tsx`) and Studio's import preview (`applications/studio/src/features/sound/AudioImportModal.tsx:33,76`)
  **[pre]**.
- Creator's reference-clip audio bypasses the mixer entirely. `AudioOut` makes its own `new AudioContext()`, decodes the
  whole track with mediabunny's `AudioBufferSink` into one AudioBuffer (clips ≤ 600 s), and plays
  `createBufferSource()` → `ctx.destination`, restarting on >0.1 s drift
  (`applications/creator/src/motion/reference/referencePlayer.ts:208-269`, header :13-14) **[pre]**.

**SoundNode**
- One node type with `mode: 'ambient'|'spatial'`. "WHAT THIS NODE DOES NOT OWN: the sample. Volume, rate, loop points,
  the effect rack and the bus all belong to the `SoundSampleAsset` this node references by `sampleId`"
  (`src/core/scene/nodes/soundNode.ts:58-82`).
- Public surface: `play` :267, `stop` :337, `pause` :344, `playhead` :369, `duration` :375, `seek` :378, `gain` :387,
  `playbackRate` :396, `isPlaying` :406, `mode` :519, `sampleId` :530.
- It is a bound-asset target (`boundAssetKind = 'sound'` :199, `applyBoundAsset` :541) **[changed]**: bound-asset
  support landed with Data Bindings.
- Declared card: mode, volume, loop, slice, playOnStart, Falloff (distance model, ref, max, rolloff) and Area
  (`src/properties/effects.ts:17-40`) **[pre]**.

**Clocks and pause**
- `AudioClock` maps "what context time is leaving the speakers now" onto `performance.now()` through
  `getOutputTimestamp()`, smoothed, snapped on resume (`src/audio/audioClock.ts:1-21`; `audioManager.ts:78-85`)
  **[new]** (`3cf34107`, 2026-12-09).
- `audioNow()` is the movie recorder's clock while recording, else `performance.now()` (`sound.ts:84-92`) **[pre]**.
- `AudioManager.frame(gamePaused)` pauses and resumes voices on `pausingBuses()` when the application's pause flips
  (`audioManager.ts:351-362`, `_pauseWithGame`/`_resumeWithGame` :428-446; `buses.ts:425`).
- The scene's audio pass places the listener at `this.activeCamera` (`src/core/scene/scene.ts:1175-1190`), and passes
  `gamePaused = this._hasStarted && paused && !CleoEngine.authoringMode` (`scene.ts:1100`) **[pre]**.
- Engine pause (player Pause, debugger breakpoints) calls `AudioManager.Instance.suspend()` = `Howler.mute(true)`:
  "Muted rather than stopped … resuming picks the music up where it was"
  (`applications/studio/src/player/session.tsx:133-135,284-295`; `audioManager.ts:486-487`) **[pre]**.

**Captions**
- One `CaptionStore` per application: dialogue lines and sound captions, drawn by
  `core/screens/captionsOverlay.ts`. Player prefs are kept in save storage (`src/audio/captions.ts:1-9`).
- `show(text, { speaker, color, seconds, kind: 'dialogue'|'sfx', direction })` (:66-73, :110-133). The clock is
  `performance.now` "a test or a movie gives its own" (`setClock`, :102-105). Script API `Captions.show`
  (`src/audio/captionsApi.ts:49`) **[pre]**.

**Autoplay and AudioContext resume**
- There is no engine resume or unlock code. Only Howler's own unlock is relied on (`audioManager.ts:70-75`). The only
  explicit `ctx.resume()` calls are offline (`movieAudio.ts:707`) and Creator's own context (`referencePlayer.ts:240`)
  **[pre]**.
- Studio's Play window sets `autoplayPolicy: 'no-user-gesture-required'` ("Nobody clicks inside a freshly opened
  application window before its music should start") (`applications/app-kit/desktop/playWindow.js:159-160`) **[pre]**.
- The published desktop template and Studio's own windows set no `autoplayPolicy` (`gameTemplates.js:61-67`;
  `main.js:283,309-313`). Electron's `autoplayPolicy` "Defaults to `no-user-gesture-required`" —
  [Electron WebPreferences](https://www.electronjs.org/docs/latest/api/structures/web-preferences).
- The embed iframe gets `allow = 'fullscreen; autoplay; gamepad; xr-spatial-tracking'` by default
  (`applications/studio/src/player/embed/sdk.ts:74`) **[new]** (`212804e6`).
- Headless NetSync host: "Audio and UI become no-ops (Howler needs `window`)" (`docs/design/netsync.md:424`) **[pre]**.

### Inferences
**Routing a video's sound.**
1. `Howler.ctx.createMediaElementSource(video)` must use the same context; a node on another context cannot connect (see
   the warning at audioManager.ts:70-75).
2. For a spatial video, add a `PannerNode` configured from `SpatialSettings`, positioned each frame by the scene's audio
   pass like `sound.syncSpatial()` (scene.ts:1195).
3. Connect to `AudioManager.Instance.mixer.inputFor(bus)` (bus chosen on the video asset or node, default `sfx`, with a
   `voice`/dialogue option for talking heads so ducking applies). Alternatively give the video asset a `SoundSettings`
   and go through a `Sound`'s rack via `inputNode`, which buys per-asset effects, occlusion-style trim and the bus picker
   for free.

Live camera audio is the same with `createMediaStreamSource`. Both are Web Audio rules, not tested here:
- once an element is a source node, its audio is heard only through the graph;
- cross-origin media without CORS yields silence.

**Pause semantics.** Engine pause (Howler.mute) silences a mixer-routed video but does not stop its picture: the node
must also `video.pause()` on `engine.isPaused`. App pause should pause the video when its bus `pausesWithGame`,
mirroring `_pauseWithGame`.

**Sync.** A `<video>` keeps its own audio and video in sync. The `AudioClock` matters only for aligning video with music
beats or input. For frame-accurate offline work (§7) the clock is the movie clock, not the element.

**Captions.** A video's WebVTT `<track>` cues, or a sidecar `.vtt` asset, can be forwarded to `captionStore.show` /
`update` with `seconds` = cue length. This respects the player's caption settings, size and speaker names without a
second caption renderer. HTML-in-Canvas would not paint native `<video>` captions anyway (§1 explainer).

**Autoplay.** Desktop (Studio Play window, published desktop, Studio itself) allows unmuted autoplay by Electron's
default. On the web, unmuted autoplay before a gesture is blocked by browser policy, so a video node needs a "start
muted, unmute on first gesture" policy tied to Howler's unlock. This is general browser knowledge, not verified here.

**Host.** The headless host must keep a video node's state (playing, start time, rate) with no element and no audio.

### Gaps
- Not checked: whether Howler's `masterGain` sits after the mixer's master in every path (mixerGraph.ts:77 says it does:
  "where master ends (howler's master gain live …)"), which decides whether `Howler.mute` covers a source wired straight into a bus.
- No measurement of `MediaElementAudioSourceNode` latency against the `AudioClock`.

---

## 3. Assets: kinds, texture records, the reconciler, the references walker, importing a video kind; Creator's video code

### Takeaway
Studio has 31 asset kinds. Bytes arrive as `image` or `audioSource`, with real extensions; authored records use virtual
extensions. Large binaries (scans) live as one Blob per asset in their own IndexedDB store, read by slice through an
engine payload resolver. That is the right template for video files, which must never be read whole.

Pitfalls:
- `.webm` is already claimed as an **audio** extension.
- The texture reconciler auto-mints records for any unfiltered TextureManager id.

Creator already has a complete video stack on **mediabunny** (WebCodecs): probe, frame-accurate seek, a proxy-width
`CanvasSink`, audio decoded into an AudioBuffer, camera recording to MP4/WebM, and live camera through a hidden
`<video>`. It does not use MSE, HLS or DASH.

### Cited Findings
**Studio kinds and extensions**
- `AssetKind` lists 31 kinds (`applications/studio/src/utils/vfs.ts:37-39`) **[changed]**. Virtual extensions
  `KIND_EXT` include `.pointcloud`, `.splats`, `.volumescan` (:50-79).
- `AUDIO_EXTS = ['.wav', '.mp3', '.ogg', '.m4a', '.flac', '.aac', '.opus', '.webm']` (:87), claimed by `kindOfExt`
  before images (:224).
- Byte kinds are `image | audioSource`, which keep real extensions (:90-95) **[pre]**.
- Upload routing: `IMAGE_EXTS` includes `.ktx2` (`applications/studio/src/features/assets/uploadRouter.ts:12`),
  `SCAN_EXTS = ['.ply', '.las', '.laz', '.splat', '.spz']` (:34), `isAudioFile` (:80-81), `runUpload` (:148) **[new]**
  (scans, `1d08c57d`).
- Explorer behaviour per kind is one large switch, about a dozen arms per kind (`findAsset`, size, preview, delete,
  rename, …) (`applications/studio/src/features/assets/assetKinds.ts:234,245,271,274,289,409,444,510,557,763,817,910,927`)
  **[pre]**.

**Large binaries (template for video)**
- Scans: "ONE Blob per asset, keyed `p:<project>:<assetId>` in their own object store. IndexedDB keeps a Blob on disk,
  and slicing one reads only that range … a scan of a gigabyte is never in memory whole" (`applications/studio/src/utils/scanStore.ts:1-7`).
- The engine side is `setPayloadResolver(kind, resolve)`, one resolver per kind, with `url:`-prefixed ids opened by a
  URL opener (`src/core/assets/payloadSources.ts:1-40`) **[new]**.
- The scans commit `1d08c57d` (172 files) is the end-to-end pattern for a new binary asset kind:

  | Area | Files |
  |---|---|
  | Engine | `src/core/assets/payloadContainer.ts`, `payloadSources.ts` |
  | IndexedDB store | `app-kit/src/utils/idb.ts` |
  | Studio kinds and upload | `vfs.ts`, `assetKinds.ts`, `uploadRouter.ts`, `VfsContext.tsx` |
  | References and edges | `references.ts`, `assetEdges.ts` |
  | Bundles and folders | `bundle*.ts`, `folder/*` |
  | Publish | `pack.ts`, `buildMultiSceneGameData.ts`, `playerContract.json` |
  | Player | `gameContent.ts`, `index.tsx`, `session.tsx` |
  | Agent and MCP | agent bridge `imports.ts`, `libraries.ts`; MCP `catalog.mjs`, `tools.mjs` |
  | Docs | `docs/reference/file-formats.md`, `node-types.md`, studio pages |

  (`git show --stat 1d08c57d`) **[new]**.

**Texture records and the reconciler**
- `TextureSource = {kind:'image', imageId} | {kind:'pack', spec, bakedImageId?} | {kind:'runtime'}`
  (`applications/studio/src/utils/textureAssets.ts:16-30`) **[unchanged]**.
- Byte-less live textures are minted as `runtime`, and a `runtime` record whose texture now has bytes is upgraded to
  `image` (:291-295, :341-358) **[changed]**.
- The reconciler's input is every TextureManager id passing `isUserTexture`, which excludes `__editor__`, `__debug__`,
  `__uiComposite:`, derived, LOD and `Null` (`VfsContext.tsx:32-34`, :118) **[changed]**.

**References walker (publish)**
- `collectPublishedTextureIds` runs a generic deep walk over `textures` maps, script `{ $asset:'texture' }` refs,
  tilesets, `ui.textureId`, particles, sprite effects, impostors and weather (`applications/studio/src/utils/references.ts:156-200`)
  **[unchanged]**.
- Scans are collected separately by node type (`collectScanIds`, `.../publish/buildMultiSceneGameData.ts:355-370`)
  **[new]**.
- `assetEdgeCoverage.test.ts` guards that every kind has an edge arm (`applications/studio/tests/assetEdgeCoverage.test.ts`
  exists) **[pre]**.

**Creator video code (reuse candidates)** **[pre]** (all predate 922680cf except liveFace.ts)
- Import and probe (`applications/creator/src/motion/reference/videoImport.ts:1-6`): "Read with mediabunny … the
  container's size, rotation, length, codec and average frame rate, whether the browser can decode it at all
  (WebCodecs: H.264, HEVC where the GPU has it, VP8/9, AV1 -- not ProRes or DNxHD), and whether it has sound."
  - `openVideo(blob)` = `new Input({ source: new BlobSource(blob), formats: ALL_FORMATS })` (:15-17).
  - `probeVideo` uses `track.canDecode()`, `computeDuration`, `computePacketStats`, `getPrimaryAudioTrack` (:20-44).
  - The file is stored as a private library file, never rewritten (:47-59).
  - `quickFileHash` hashes the head and tail 64 KB (:65-70).
- Document: `VideoAssetDoc { fileName, mime, sizeBytes, width, height, rotation, duration, start, codec, fps,
  frameCount, vfr, hasAudio }`, `STANDARD_RATES` with exact NTSC values, `isVariableRate`
  (`.../reference/videoDoc.ts:9-35,59-70`).
- Playback (`.../reference/referencePlayer.ts:1-14`): "Frames come from a mediabunny CanvasSink at a proxy width …
  Seeking a <video> element is not frame-accurate; a sink is -- it decodes from the keyframe before the asked time up to
  the exact frame -- and it reads variable frame rate by the frames' own timestamps."
  - Paused or scrubbing: one `getCanvas(v)` at a time.
  - Playing at up to 4x: an iterator read ahead, restarted on jumps or when more than 3 frames behind.
  - Every frame is handed to listeners at once, because the sink's canvas pool reuses canvases:
    `new CanvasSink(this.track, { width: w, poolSize: 6 })` (:79-81).
- Engine backdrop: frames go to `renderer.setReferenceBackdrop({ source: canvas, width, height, version, rect,
  opacity, flipX })` (`applications/creator/src/motion/ui/referenceBackdrop.ts:6-30`). It is drawn by
  `editorOverlays.ts:309-310,386-389`, but the `referenceBackdrop` program is class `editor`
  (`src/graphics/programClass.ts:74`) and so is stripped from published players.
- Camera: `openCamera()` = `getUserMedia({ video: { width:{ideal:1280}, height:{ideal:720}, frameRate:{ideal:30} },
  audio: true })`, falling back to video only (`.../reference/cameraRecord.ts:11-18`).
  - Recording: `MediaStreamVideoTrackSource` / `MediaStreamAudioTrackSource` → MP4 where H.264 encodes, else WebM
    (VP9/VP8/AV1) (:28-67).
  - Preview: `<video muted playsInline autoPlay>` with `srcObject` (`.../motion/ui/CameraRecorder.tsx:25-33,69`).
- Live face **[new]** (`77b0a04d`, 2026-12-12): a hidden muted `<video>` with `srcObject = stream`, `play()`, then a rAF
  tick (`.../motion/face/liveFace.ts:107-147`). The tracker reads a frame only when `video.currentTime` changed, through
  MediaPipe `detectForVideo` in `runningMode: 'VIDEO'` (`.../motion/face/faceTracker.ts:45,123-135`).
- Dependencies: `mediabunny ^1.65.2` in both `applications/creator/package.json:26` and `applications/studio/package.json:46`.
  `VIDEO_ACCEPT = '.mp4,.m4v,.mov,.webm,.mkv,video/*'` (`applications/creator/src/core/importKinds.ts:9-12`).
- No MSE, HLS or DASH code exists anywhere (`MediaSource|hls|dash|.m3u8|.mpd` grep over `src`, studio, creator and
  app-kit: no hits).

### Inferences
**A Studio video kind.** Model it as a byte kind, `videoSource` with real extension, plus an authored record (`.video`)
carrying probe data (the `VideoAssetDoc` shape), playback defaults (loop, muted, bus, spatial) and a poster thumbnail.
This mirrors `audioSource`/`soundSample` and `image`/`texture`. Store the bytes in a dedicated object store, as scans do,
never as an in-memory byte array like images and sounds. `uploadRouter` must sniff `.webm` (mediabunny
`getPrimaryVideoTrack`) before treating it as audio.

**Texture binding.** A video's GPU texture should be registered under a prefixed id (`__video:<assetId>`) excluded
from `isUserTexture`, the picker and publish texture bytes. Alternatively add a `TextureSource` kind
`{ kind: 'video', videoId }` so a `.tex` record can point at a video, and materials and sprites keep binding by texture
id. The second option lets `TextureSlotPicker` offer videos as textures with no material changes.

**Reuse.** Creator's `probeVideo`/`VideoAssetDoc`/`snapFrameRate` port nearly verbatim into an app-kit module shared by
Studio and Creator, as TextureSlotPicker and TextureInspector were. `ReferencePlayer`'s CanvasSink path is the model
for frame-accurate offline stepping (§7). Its whole-track AudioBuffer is too costly for long clips at runtime, so
runtime playback should use `<video>` and mediabunny should be kept for import, thumbnails and movie render.

**References.** The walker needs a `collectVideoIds` (by node type and by `textures` maps naming `__video:` ids), plus
an `assetEdges` arm (coverage test).

### Gaps
- Not read: `bundleMerge.ts` and `folder/layout.ts`, the details of how a new byte kind lands in `.cleoproj.zip` and
  project folders.
- Not checked: whether the Creator library's `kind: 'video'` assets are visible to Studio. They live in app-kit's
  `creatorLibrary`.

---

## 4. Publishing and the player: game.bin, contract 104, binary streaming, KTX2, remote content, boot, embed, Electron

### Takeaway
game.bin is read by byte range at boot and on demand: desktop `game://` serves ranges; web uses HTTP Range, falling
back to one whole read if the host ignores Range.

How assets stream now:
- Textures (working tree): KTX2 textures stream their mip levels through a `{ read(offset, length) }` source.
- Scans: one chunk per part, read on demand.
- Sounds: read **whole** at boot.

A packed video must follow the scan or KTX2 pattern, not the sound one, and a `<video>` element cannot read game.bin
ranges directly.

The player contract is **104** (KTX2). A bump means:
1. incrementing `playerContract.json`;
2. appending a "vN …" rationale saying what an older player would silently do;
3. rebuilding the player (`build.json`). Publish refuses a mismatch, and the player refuses newer manifests.

Remote content is now **Data Binding asset mode** only (`BoundAssetTarget`); the node URL fields were retired, at
contract 100. Published apps run in browsers (web) and in Electron 45.5 (desktop, `game://`, sandboxed, CanvasDrawElement
on, no permission or display-media handlers). The NetSync host is headless Node.

### Cited Findings
**Contract**
- `"contract": 104`. The v104 note reads: "ships textures as KTX2 … a v103 player hands the file to the browser's image
  decoder, which cannot read it, so every such texture is dropped … with only a warning per texture"
  (`applications/studio/src/features/publish/playerContract.json:2-3`) **[changed]** (64→104).
- The rule (`pack.ts:62-72`): "Bump it whenever the packer starts emitting something an older player cannot read."
  `publishClient.ts:101-104` refuses publishing when `build.contract !== PLAYER_CONTRACT`. The player throws when
  `data.contract > PLAYER_CONTRACT` (`applications/studio/src/player/boot.tsx:149-152`).
- Recent bumps: `315dcf75` (104), `58206bcd` (103), `48f54d65`, `316cea55`, `55886134` (100)
  (`git log -- playerContract.json`).
- Additions an old player already tolerates are documented in pack.ts as "No contract bump" (`pack.ts:135,147,166`)
  **[pre]**.

**How game.bin is read**
- `GameSource` has three kinds (`applications/studio/src/player/gameSource.ts:1-10`):
  - `range`: "a desktop application (game:// serves ranges …) and a web build whose host honours Range";
  - `blob`: Play in window, from IndexedDB;
  - `buffer`: "a web host that ignores Range: the file is read once, whole".
- `readBlob(o, l, type)` (:29) fetches the **whole** range before returning on the range source (:150-157), slices on
  the blob source (:106), and views on the buffer source (:70). The first probe is 1 MiB (:51) **[pre]**.
- Span coalescing: `DEFAULT_SPAN_OPTIONS = { maxGap: 64 KiB, maxSpan: 16 MiB }` (`.../player/byteSpans.ts:1-7,29`).
  Chunk codecs are DEFLATE and meshopt (`.../player/chunkDecode.ts:1-7`) **[pre]**.
- Requirements: "The cross-origin isolation headers … are optional. Range requests are optional." (`REQUIREMENTS.md:227-228`).
- Sounds: every sound blob is read at boot (`pool(data.sounds …)`, `readBlob` → `addSoundFromBlob`)
  (`boot.tsx:390-395`) **[pre]**.
- Textures (working tree, uncommitted): a KTX2 texture is "streamed instead (TextureManager.addStreamedTexture) …
  its preview read as one range of game.bin … its finer levels after the first frame", using
  `{ read: (offset, length) => source.read(at + offset, length) }`, with `streamer.previewsOnly = true` until the entry
  scene starts (`boot.tsx:344-365`, :643, :654) **[new]**.
- Scans: "each one's header and its parts, one chunk each, which the player reads one at a time while the scene runs …
  Player contract 95" (`.../publish/pack.ts:186-190`; magic :198-200; collected by `buildMultiSceneGameData.ts:288-298`)
  **[new]**.
- KTX2 publish: encoded in the project worker and cached by content and settings (`.../publish/ktx2Textures.ts:1-15`).
  Context and role planning (:135-175). The transcoder is an **optional player part**
  (`applications/studio/src/player/ktx2Transcoder.ts:1-15`; `applications/studio/vite.player.config.ts:19-23,39-61`
  `'ktx2-transcoder'`) **[new]**.

**Remote content (Data Bindings)**
- Commit `55886134` (2026-12-17): "contentSource, contentUrl, contentAuth, showWhileStreaming … are gone from Model,
  Point Cloud and Gaussian Splats nodes … content from an address comes from Data Bindings" (`git show 55886134`)
  **[new]**.
- `BoundAssetKind = 'model' | 'pointCloud' | 'splat' | 'volumeScan' | 'sound' | 'sprite' | 'elementModel'`
  (`src/core/scene/boundAsset.ts:15`). `BoundAssetTarget { boundAssetKind; boundAssetState; applyBoundAsset(request,
  signal, access); clearBoundAsset() }` (:113-122). Only the latest request may show, and older ones are cancelled via
  the signal (:1-7). Access is decided by the source (`auth: 'none'|'cookies'`), "never by the script" (:101-108)
  **[new]**.
- `DataBindingNode` mode `'property' | 'asset'` (`src/core/scene/nodes/dataBindingNode.ts:11-14`). Its refusal message
  names the parents that can show a bound asset (:224). `parent.applyBoundAsset(request, abort.signal, { auth })`
  (:233) **[new]**.
- Sprite example: `fetchBytes` downloads the whole image with progress, then `addTextureFromBlob` (an auto id), then the
  tileset is swapped (`src/core/scene/nodes/spriteNode.ts:127-160`) **[new]**.
- Docs: "a publish packs nothing for an address". Content events are `ContentProgress`, `ContentLoaded` and
  `ContentFailed` on the `content` channel. CORS needs `Access-Control-Allow-Origin` and
  `Access-Control-Expose-Headers: Content-Range` for range-read files (`docs/studio/data.md:90-125`, :106-107, :113-120)
  **[new]**.
- HTTP helpers: `ContentAuth`, `requestInit`, `parseContentRange` (`src/core/assets/httpRanges.ts:9,19,29`). Studio's
  remote content worker is `applications/studio/src/features/remoteContent/remoteContentHost.ts:1-20`, with player
  `remote/*` modules **[pre]**/**[new]**.

**Embed**
- `cleo-embed.js` makes the iframe with `frame.allow = options.allow ?? 'fullscreen; autoplay; gamepad; xr-spatial-tracking'`
  (`applications/studio/src/player/embed/sdk.ts:1-11,28-29,74`). It lists no `camera`, `microphone` or
  `display-capture` **[new]** (`212804e6`).

**Where published apps run**
- Web, any current browser (`REQUIREMENTS.md:30-45`).
- Desktop Electron:
  - The template's `main.js` registers `game://`, appends `CanvasDrawElement` and creates a `BrowserWindow` with
    `contextIsolation`, `sandbox` and a preload for saves. It sets no `autoplayPolicy` and no permission handlers
    (`applications/app-kit/desktop/gameTemplates.js:11-24,52-68`).
  - Package `electron: '^' + (electronVersion || '45.5.0')` (:149-157). Studio's shell is `"electron": "^45.5.0"`
    (`applications/app-kit/desktop/package.json:127`). "Electron 45 (Chromium 156, Node 24)" (`REQUIREMENTS.md:12`).
- `game://` is cross-origin isolated with `COOP: same-origin` and `COEP: credentialless`
  (`applications/app-kit/desktop/gameProtocol.js:17`). game.bin is served with `Accept-Ranges`, 206 and 416
  (:105-120). "Every other file goes through net.fetch" (:9-10) **[pre]**.
- Studio Play window: `sandbox: true`, `backgroundThrottling: false`, `autoplayPolicy: 'no-user-gesture-required'`
  (`playWindow.js:146-162`) **[pre]**.
- No `setPermissionRequestHandler`, `setDisplayMediaRequestHandler` or `desktopCapturer` anywhere in
  `app-kit/desktop`, companion or host (grep) **[pre]**. "By default, Electron will automatically approve all permission
  requests" — [Electron security](https://www.electronjs.org/docs/latest/tutorial/security). `getDisplayMedia` is granted
  through `session.setDisplayMediaRequestHandler` with `desktopCapturer.getSources` —
  [Electron desktopCapturer](https://www.electronjs.org/docs/latest/api/desktop-capturer).
- NetSync host: "A Node process that runs a application headless — a published `game.bin` on an engine with no
  renderer" (`applications/host/README.md:1-5`). Companion is a tray app for the agent host, not a runtime
  (`applications/companion/README.md:1-5`) **[pre]**.

### Inferences
**Packing a video into game.bin.** A `<video>` needs a URL with byte-range semantics to seek. Three options:
- **(a) Separate files beside game.bin** (`media/<id>.mp4`): the simplest. Web servers handle Range for `<video>`. On
  desktop, `game://` serves non-game.bin files through `net.fetch`, so Range support for `<video>` seeking over
  `game://` must be verified (gap). It may need a ranged handler like `serveGameBin`.
- **(b) Inside game.bin, decoded by mediabunny** from a custom range source over `GameSource.read`. This is exactly the
  `{ read(offset, length) }` seam the working-tree KTX2 streamer uses. Frames are WebCodecs `VideoFrame`s uploaded as
  textures, and audio comes from `AudioBufferSink` or `AudioDecoder` into Web Audio. That makes A/V sync Cleo's job.
  mediabunny would ship as an optional player part (`video-decoder`), like `ktx2-transcoder`.
- **(c) MSE over game.bin ranges**: the most complex, with no precedent in the codebase.

Never use `readBlob` for video on the range source, because it downloads the whole range first.

**Contract.** Any of these emits new manifest fields (`videos?: PackedVideo[]`) and a new node type, so it is a
contract bump to **105**, with a v105 note in the established style ("a v104 player has no such class, so parseNodeJson
falls through to Node.parse and … nothing logged").

**Remote URLs.** The idiomatic route is a new `BoundAssetKind` (`'video'`) on a video node implementing
`BoundAssetTarget`. The record's field names a URL, a `.m3u8`, or a `.mpd`. The node:
1. sets `video.src` (progressive MP4/WebM, native HLS on Safari);
2. or attaches `hls.js` / `dash.js` via MSE (optional player part);
3. reports `boundAssetState`;
4. fires `content` events.

A `crossOrigin = 'anonymous'` / `'use-credentials'` choice must follow the binding's `auth`. Without CORS the frames
are tainted (no GPU upload) and the audio is silent in Web Audio (web platform rules).

**Desktop COEP: credentialless.** A cross-origin `<video>` without CORS can still play as a DOM element (screen UI). It
cannot be uploaded to a texture.

**Camera and screen capture.**
- Desktop: `getUserMedia` works by Electron's default auto-approve (Creator already uses it in desktop Studio).
- Screen capture: `getDisplayMedia` probably needs a `setDisplayMediaRequestHandler` in Studio's `main.js`, the Play
  window and the published template (uncertain, see Gaps).
- Embedded web apps: the embed default `allow` must gain `camera; microphone; display-capture`, or the host page must
  pass them.
- Headless host: the node must no-op.

### Gaps
- Not verified: whether `net.fetch(file://…)` in the game protocol answers `Range` requests with 206, which `<video>`
  seeking needs.
- Not verified: Electron 45 behaviour of `getDisplayMedia` with no handler. The Electron docs fetched did not state the
  default.
- Not verified: whether Electron 45's bundled FFmpeg includes H.264/AAC (proprietary codecs) and HEVC in a published
  app. This decides the codec matrix for packed video.

---

## 5. Studio: inspectors, declared properties, pickers, panes, Add palette, gizmos, node registration, feature modules

### Takeaway
New engine nodes get their inspector from `declareProperties` rows in `src/properties/<family>.ts` (full engine only),
and every label needs a docs-table row (test-enforced). Studio routes custom cards by `nodeType` in `PropertyEditor`.

Viewport panes still offer only seven presets, so no authored camera can be looked through. The camera gizmo attaches
by `instanceof CameraNode`. The texture picker is shared via app-kit. Optional features are catalog entries plus a
`src/modules/<id>` module that registers parsers and factories and loads as a player chunk.

### Cited Findings
**Inspector**
- Routing by node type: `{ props.node.nodeType === 'camera' && <CameraEditor …/> }` and siblings for light, footsteps,
  music, decal, sequence and others (`applications/studio/src/features/nodeInspector/propertyEditors/PropertyEditor.tsx:132-153`)
  **[unchanged]**.
- Declared cards include:
  - `declareProperties(Node, 'Transform', …, { kind: 'transform' })` (`src/properties/transform.ts:10-20`);
  - `LightNode 'Light'` with sections Emission, 2D, Shadows (`castShadows`), Baking, Cone, Emitter, Source
    (`src/properties/environment.ts:22-56`);
  - `CameraNode 'Camera'` (`src/properties/cameras.ts:21`);
  - `SoundNode 'Sound'` (`src/properties/effects.ts:17`).

  The registry index imports every family (`src/properties/index.ts:1-30`); "the published player never loads it"
  (:2) **[pre]**.
- Docs rows: "every declared label must have its docs row in its card's section of the node inspector's page"
  (`applications/studio/tests/declaredProperties.test.ts:8-11`, test `'%s: every row has its docs row'` :46) **[pre]**.
- Light card chrome: `<Collapsable title='Light' icon={<LightIcon />} … persistKey='light'>` with `DeclaredSection`
  (`.../propertyEditors/LightEditor.tsx:4,9,60`) **[pre]**.

**Pickers and slot editors**
- `TextureSlotPicker` lists TextureManager ids minus `Null`, `__editor__`, `__debug__` and derived ids. Thumbnails come
  from `textureImage(id)?.src` (`applications/app-kit/src/materials/editor/TextureSlotPicker.tsx:24-27,78`). Studio and
  Creator re-export it (`applications/studio/src/features/texture/TextureSlotPicker.tsx:1-3`) **[changed]**.
- The slot editor sets the id and the `has` flag (`applications/app-kit/src/materials/editor/TextureInspector.tsx:18-22`)
  **[changed]**.

**Viewport panes and preset cameras**
- `PanePreset = 'perspective' | 'top' | 'bottom' | 'front' | 'back' | 'left' | 'right'`, default four panes
  (`applications/app-kit/src/viewportPanes/paneState.ts:11,106`). Panes are allowed only in Scene or Landscape mode,
  outside Play, in 3D (`applications/studio/src/features/viewportPanes/paneState.ts:26-35`) **[changed]** (moved).
- The engine still accepts any CameraNode per pane (`src/graphics/renderer.ts:2044`) **[unchanged]**.

**Camera gizmo**
- A lit solid body built from `CameraGeometry`, `castShadow: false`, `overlayDepthWrite: true`, made editor-only by
  `chrome()` (= `markEditorOnly`) (`applications/studio/src/utils/editorHelpers.ts:84,616-640`).
- Attached when `node instanceof CameraNode` and not the view camera (`:2059-2064`).
- `isEditorOnlyNode` is "the one predicate the renderer asks before deciding whether a node belongs to the SCENE or to
  the overlay layer drawn after post-processing" (`src/core/scene/editorNodes.ts:3-13`) **[unchanged]**.

**Add palette**
- An entry is `{ id, label, icon, category, dimension?, placeable?, create }`, for example:
  - decal (`.../sceneInspector/addCatalog.ts:639-640`);
  - spatial and ambient sound, "Two menu entries, ONE node class" (:666-677);
  - footsteps (:693-694);
  - pointCloud with `placeable: false` (:857-858);
  - "Model (Data Binding)" (:867-870).

  **[pre]**/**[new]**.

**Registering a node type end to end**
- A core node (Footsteps, `eaec89e9`, before 922680cf) touches:
  - `src/core/scene/nodes/nodeType.ts`, `parseNodeJson.ts` and the node file;
  - `PropertyEditor.tsx`, `addCatalog.ts`;
  - `utils/scripts.ts` (script base-type labels), `utils/viewportIconKinds.ts`;
  - `agentBridge/libraries.ts`, `applications/mcp/src/catalog.mjs`

  (grep `'footsteps'`) **[pre]**.
- A feature-module node (Point Cloud, `1d08c57d`) adds:
  - `src/modules/catalog.ts` and `src/modules/<id>/index.ts` + `api.ts`;
  - `src/modules/all.ts`, `loaders.ts`;
  - `src/properties/<id>.ts` + `index.ts`;
  - scene typed set by node type (`scene.ts:1521-1522`);
  - `programClass.ts`/`programUsage.ts`, `featureSubsystems.ts`;
  - Studio `nodeIcons.tsx`, `nodeCategories.ts`, `sceneNodeParts.tsx`;
  - docs `node-types.md`

  (`git show --stat 1d08c57d`) **[new]**.
- Module: `install(reg) { reg.nodeType('pointCloud', …); reg.factory(RENDER_FACTORY.pointClouds, …) }`. "a published
  application built with it loads it as a chunk of its own" (`src/modules/pointClouds/index.ts:1-20`) **[new]**.

**Feature catalog**
- `FeatureDef { id, label, description, group, dependsOn?, nodeTypes?, strip?, shaderModules?, materialTypes?,
  renderSettingsOff?, apiNames?, setting?, experimental?, experimentalNote? }` (`src/modules/catalog.ts:36-77`).
- What leaving a feature out does at publish (strip nodes before textures and sounds are collected, render settings
  off, shader modules dropped) (:1-17).
- Groups include `rendering`, `data`, `cinematic`, `platform` (:19-32). Entries: decals (:135-141), gameUi (:261-265),
  sequencer (:269-273), data (:277-281), pointClouds (:289-295) **[unchanged]**/**[new]**.

### Inferences
**Video node.** Make it a **feature module** (`video`, group `rendering` or `effects`; experimental at first): node
types such as `videoPlayer` (in-scene, drives a texture id) plus optionally `uiVideo`, `apiNames: ['VideoNode', …]`,
and its decoder part. It gets:
- a declared `'Video'` card: source asset, loop, autoplay, muted, volume, bus, spatial falloff (reuse the Sound rows'
  shape), playback rate, target texture id;
- a node-type ladder entry in `scene.ts`, since the kind mask is full;
- an Add entry under `audio` or `effects`;
- a live poster or preview in the card, like LightProbeEditor's polling preview.

**Render-target or capture node.** The same, plus:
- a pane entry that "looks through" an authored camera or capture. Today `PanePreset` is a closed union, so this needs
  a new pane kind `{ kind: 'camera', nodeId }`; the engine side already exists;
- a gizmo branch with a frustum outline.

**Render and light layers.**
- A **node-level** row (on Node, in a new declared section beside Transform, or on the Model, Sprite, Particle and Decal
  cards) for "Render layers".
- A **Camera** row ("Renders layers").
- A **Light** row ("Lights layers"), as a `Shadows`-like section in the Light card.

All three need docs rows (test), and the widget can copy `LayerMaskDropdown`'s pattern (§9).

### Gaps
- Not read: `nodeIcons.tsx`, `nodeCategories.ts`, `sceneNodeParts.tsx`, nor where the Add grid shows the `experimental`
  label.

---

## 6. Scripting: the API surface, decorators, how nodes expose methods and properties, async APIs, docs conventions

### Takeaway
Scripts are TypeScript classes extending a node class. Public node methods and properties are the API: SoundNode's
`play`/`seek`/`playhead` are what scripts and the Sequencer call. Decorators come only from `cleo/decorators`. `App` is
the global facade, and it guards headless.

Async operations return Promises (`App.loadScene`, `preloadScene`, `setFullscreen`; `applyBoundAsset`). New exports are
classified in `tests/api/publicApi.json` and should be tagged `@experimental`. Asset-typed script fields have a closed
kind list (`material`, `texture`, `sound`, `tileset`, `spriteEffect`), so a `Video` field kind needs a new entry and
resolver.

### Cited Findings
- `src/decorators.ts:13-14` exports `child, find, node, bind, onAction, …, save, options, synced, netcall` and their
  types **[pre]**/**[changed]** (`synced`/`netcall` with NetSync).
- `export const App = {` (`src/core/app.ts:210`):
  - `App.movieRender` tells a script it is being filmed (:80-94, :305-308);
  - `getRenderSettings` returns undefined on headless (:435-438)

  **[changed]** (renamed from Game, `5ee0efcb`).
- Promise-returning App APIs: `App.loadScene(…): Promise<void>`, `App.preloadScene(…): Promise<boolean>`,
  `App.setFullscreen(on): Promise<boolean>` (`docs/scripting/scene-and-app.md:12-14,38`) **[pre]**.
- Script model: "Scripts are TypeScript classes that extend a node type and are attached to nodes in Studio; public
  fields become values you can tune per node" (`docs/scripting/README.md:3-5`). The page index is at :9-37 (Audio,
  Rendering, Events, Multiplayer, Live data, Embedding…) **[pre]**.
- Asset field kinds: `AssetFieldKind = 'material' | 'texture' | 'sound' | 'tileset' | 'spriteEffect'`
  (`src/core/properties/types.ts:28-30`). `registerClassType(Texture|Sound|…)`, `registerAssetResolver('texture'|'sound')`
  (`src/core/properties/assetKinds.ts:15-29`) **[changed]**.
- Typed name tokens: `LayerName` is "A collision layer name" (`src/core/scripting/fieldTypes.ts:92,147-148`), labelled
  in `NAME_LABEL` (`src/core/properties/types.ts:228-232`). The property kind `'layers'` prints as
  `CollisionMask`/`CollisionLayer` (`types.ts:50,145,248`) **[pre]**.
- Node events on a channel of their own: Music fires `Section`, `Bar`, `Beat`, `MusicStart`, `MusicEnd` on `music`.
  "Each of these nodes has a **Channel** field" (`docs/scripting/events.md:224-233`). Channel table: `game`,
  `animation`, `engine`, `ui`, `music`, `dialogue` (:35-40) **[pre]**.
- Public API classes: runtime, feature, tooling, experimental, internal. "Tag a new export `@experimental` until it has
  been used by a real project." `publicApi.test.ts` compares exports with `tests/api/publicApi.json`
  (`docs/design/public-api.md:9-33`) **[new]** (2026-12-17). The bound-asset API follows it (`@experimental` throughout
  `src/core/scene/boundAsset.ts:14-121`).
- Headless guard idiom: "A headless engine (the NetSync host) has no renderer" (`src/core/app.ts:437`) **[changed]**.

### Inferences
**A video API in Cleo's idiom (illustrative, not existing).**
```ts
import { find } from 'cleo/decorators'
export default class Lobby extends Node {
  @find('Lobby Screen') screen!: VideoNode             // node field
  trailer!: Video                                       // needs AssetFieldKind 'video' + resolver
  async onStart() {
    await this.screen.ready                             // Promise: metadata + first frame
    this.screen.play({ offset: 0 })                     // same shape as SoundNode.play
  }
  @onEvent('video:Ended') next() { /* … */ }            // node events on its own channel, like music
}
```
- Mirroring SoundNode's surface (`play/stop/pause/seek/playhead/duration/isPlaying/gain/playbackRate`) makes Sequencer
  audio tracks drive video for free (§7).
- Camera capture fits as `VideoNode.useCamera({ deviceId?, width?, height? }): Promise<void>` and
  `useScreen(): Promise<void>`. Both resolve after permission, reject with a readable error, and no-op on a headless
  engine.
- Render and light layers should be plain numeric mask accessors (`node.renderLayers`, `camera.renderLayers`,
  `light.lightLayers`) plus name lookups through the project table, like `physics.layer('Enemies')`
  (projectSettings.ts:207). Numeric accessors with setters are keyable automatically (§7).
- A `RenderLayerName` / `RenderLayerMask` token would need a new name kind and a `'layers'` kind discriminator (a
  `table: 'collision' | 'render'`). `LayerName` and `CollisionMask` are already collision-specific.
- New names go through `apiNames` (catalog) or the feature's `api.ts`, `publicApi.json` (`npm run api:report`) and the
  docs pages (decorators are checked by `tests/decoratorDocs.test.ts`).

### Gaps
- Not read: `docs/scripting/audio.md`, to see how SoundNode methods are documented for scripts; and the attribute-type
  editor in Studio (`PropertyField`) for adding a `Video` field kind.

---

## 7. Sequencer and movie render: encoders, determinism, and what a video source must do offline

### Takeaway
Movie render is deterministic. Time comes from the frame index. The render clock (`renderNow`) and the audio clock
(`audioNow`) are pointed at movie time, and sound is **recorded as a log of voice operations** and mixed offline through
the same mixer graph. Output is MP4 through **WebCodecs muxed by mediabunny** (H.264, HEVC, AV1, VP9, with alpha
discarded) or PNG plus WAV. No MediaRecorder is used.

A video source under movie render must:
- decode the **exact** frame for movie time, by mediabunny sink, not `<video>` seeking;
- hold the frame until the decode lands, by joining `renderer.whenAssetsReady()`;
- put its audio into the AudioLog as a decodable "sound".

The Sequencer's audio track is duck-typed, so a video node with SoundNode's surface could ride on it.

### Cited Findings
- Movie encoder: "an MP4 (WebCodecs, muxed by Mediabunny) or a folder of lossless PNGs with a WAV beside it"
  (`applications/studio/src/features/sequencer/movie/movieOutput.ts:1-3`).
  - Imports `Output, Mp4OutputFormat, WavOutputFormat, StreamTarget, VideoSampleSource, VideoSample, AudioBufferSource`
    (:9-12).
  - `MovieCodec = 'avc' | 'hevc' | 'av1' | 'vp9'` (:17).
  - `new VideoFrame(canvas, { timestamp, duration, alpha: 'discard' })` (:168).

  **[pre]** (`5b19edd2`, 2026-11-29).
- Controller flow:
  1. Play session.
  2. Sequence node.
  3. Render settings and per-frame readback, "the UI drawn over it by the page itself (gameUi/uiElementCapture.ts)".
  4. Sound "mixed offline window by window".

  (`.../sequencer/movie/runMovie.ts:1-14,127`) **[changed]** (UI capture source).
- Determinism (`src/sequencer/movie/renderMovie.ts:5-24`): "the engine stepped by exactly the time between samples,
  every frame drawn and settled before it is read … The engine never runs on its own clock". Per frame: "wait for what a
  frame shows to be ready (programs, textures, the exposure reading)". `MovieEngine.whenAssetsReady()` (:27-50).
- `movieEngine.ts:128` delegates to `renderer.whenAssetsReady()` = compile-queue drain + `TextureManager.whenLoaded()`
  + auto-exposure pending read, with a 30 s timeout (`src/graphics/renderer.ts:1951-1965`) **[pre]**.
- Timing: "Every time here is derived from a frame's INDEX, never accumulated and never measured"
  (`src/sequencer/movie/movieTiming.ts:4-9`). Exact NTSC ratios (:17-30) **[pre]**.
- Render clock: "Read this, never `performance.now()`, for anything that changes the image.
  `tests/renderClockIsolation.test.ts` fails on a new wall-clock read under `src/graphics/`"
  (`src/graphics/render/renderClock.ts:1-24`) **[pre]**.
- Movie sound (`src/audio/movieAudio.ts:6-23`): "while a recording is active every `Sound` is VIRTUAL … every voice
  operation is logged at the movie time it was made". Ops are `play/stop/pause/resume/seek/rate/loop/volume/fade/pan/
  position/spatial/listener/param` (:32-49).
- `AudioMixdown.mix` decodes `log.sounds[id].bytes` with `ctx.decodeAudioData` on an `OfflineAudioContext`
  (:624-656) **[pre]**.
- Sequencer audio track: `AudioTrack { type: 'audio'; slot; sections }` (`src/sequencer/types.ts:261-265`).
  `_evalAudio` resolves the slot node and only requires `typeof node.play === 'function'`. It writes `node.gain` and
  `node.playbackRate`, calls `node.play({ offset, restart: true, vary: false })` or `node.seek(want)`, and re-seeks
  "past a fifth of a second of drift" (`src/sequencer/sequencePlayer.ts:694-737`).
- Track types: path, cameraCut, property, event, preset, foliage, script, animation, audio, spawn, control
  (`types.ts:298-300`) **[pre]**.
- Keyable properties are "every accessor with a setter … plain public fields" plus declared rows
  (`src/sequencer/keyable.ts:1-19`) **[pre]**.
- Captions in a movie: `captionStore.setClock` (`src/audio/captions.ts:102-105`) **[pre]**.

### Inferences
**Offline video frames.** `<video>.currentTime` seeking is "not frame-accurate" (referencePlayer.ts:3-5), so a movie
must decode frames with mediabunny `VideoSampleSink`/`CanvasSink` at `movieTime − startTime`. Studio already depends on
mediabunny. While `beginMovieEngine` is active (detectable through `renderClockOverridden()`, renderClock.ts:31-33), the
node switches from live `<video>` to sink decode. Each `advance(dt)` queues a decode for the new time and registers a
pending promise that `whenAssetsReady` awaits; joining `TextureManager.whenLoaded()` is the natural seam. The movie then
never shows a stale frame.

**Offline video audio.** It must enter the `AudioLog`. The lowest-friction route is to register the video file (or its
extracted audio) as a log `sound` whose bytes `decodeAudioData` can read. Chromium usually decodes the audio of MP4/AAC
and WebM/Opus containers, but this is unverified. The node then logs `play`/`seek`/`rate`/`volume` ops exactly as
virtual Sound voices do. Otherwise add an op kind carrying an AudioBuffer decoded by mediabunny `AudioBufferSink`.

**Sequencer.** A video node with SoundNode's duck-typed surface can be the slot of an existing **audio track**, which
handles enter, seek, drift and rate. A dedicated `video` track type is only needed for video-specific keys (fade to
black, which clip). Camera and light **layer masks** are keyable numbers, so a cut to the "night-vision" camera can also
key its layer mask or post chain.

**Alpha video.** The MP4 path discards alpha (`alpha: 'discard'`) and lists no alpha-capable codec, so Cleo cannot
render alpha video out today. Importing alpha video (VP8/VP9 WebM with alpha, or HEVC with alpha on Apple) for playback
is a renderer and decoder question. WebCodecs `VideoFrame` exposes alpha where the decoder supports it. Packed-alpha
(colour plus alpha side by side or stacked) is the portable fallback and needs a shader, not codec support. This is
outside the code audited here.

### Gaps
- Not checked: whether `TextureManager.whenLoaded()` can accept externally registered pending work, or only its own
  decodes. The API shape needs reading.
- No probe of `decodeAudioData` on MP4/WebM video files in Electron 45.

---

## 8. NetSync: host and peer state, clock sync, and a synced video start time

### Takeaway
Peers estimate host time from ping and pong samples (NTP-style fastest-third filter). The peer session exposes
`hostTimeNow()` and `hostTick()`, but scripts only see `viewTick` and `rewound`, with no host time.

Script state crosses by `@synced` fields (host to peers, reliable, sent whole to a peer that joins), `@netcall`s and
events. Sounds are local, triggered by synced state. The designed `PlaySequence{id, startTick}` is not implemented.

A synced video needs a host-time anchor: `@synced startedAt` (host ms or tick) plus rate and paused, and a host clock
reachable from scripts or nodes. The headless host must keep that state with no decoding.

### Cited Findings
- Clock: "Each ping/pong gives a sample … `offset = h - (t0 + t1) / 2` … uses only the fastest third of the recent
  samples — the same idea NTP's clock filter uses" (`src/netsync/session/clockSync.ts:1-9`). Getters `synced` (≥3
  samples), `rttMs`, `jitterMs`, `offsetMs` (:13-40) **[pre]**.
- `PeerSession.hostTimeNow()` / `hostTick()` (`src/netsync/session/peerSession.ts:154-156`). `tickRate` comes from the
  welcome (:128). Used for the render tick (`src/netsync/sync/syncPeer.ts:156-158`), carried props
  (`src/netsync/sync/carry.ts:262,311`) and command lead (`src/netsync/sync/commands.ts:307`) **[pre]**.
- Script surface: "fields host → peers, control lane: a synced node's `@synced` fields that changed this tick (and all
  of them to a peer that joins)". Calls and events are described too (`src/netsync/sync/scriptSync.ts:1-14`).
  `SceneNet { role, peerId, ownerOf, caller, mode?, viewTick?, rewound?, call, emit, sendEvent? }`
  (`src/core/net/sceneNet.ts:23-46`). `NodeNet` getters `online`, `isHost`, `isPeer`, `peerId`, `owner`, `isOwner`,
  `caller`, `mode`, `viewTick` (:57-98). No host-time accessor **[pre]**.
- Docs: `this.net.viewTick`, `this.net.rewound` (`docs/scripting/multiplayer.md:24-25`); `@synced` set on the host
  (:37-49) **[pre]**.
- Design §6.10: "Particles and sounds: local, triggered by synced state, `PlayAction` or netcalls … Sequencer:
  `PlaySequence{id, startTick}`; continuous tracks are seekable" (`docs/design/netsync.md:408-410`). A grep for
  `PlaySequence|startTick` in `src/netsync` finds **no implementation** **[pre]**.
- Host runtime is headless: "Audio and UI become no-ops" (`docs/design/netsync.md:424`;
  `applications/host/README.md:1-5`) **[pre]**.

### Inferences
**Minimal synced video.**
- The host owns `@synced` `{ source, startedAtHostMs, rate, paused, pausedAt }`.
- Each peer computes `position = paused ? pausedAt : (hostTimeNow() − startedAtHostMs) × rate`.
- The peer re-seeks past a drift threshold, as the Sequencer audio track does at 0.2 s (sequencePlayer.ts:736).

This needs `hostTimeNow()` exposed through `SceneNet`/`NodeNet` (for example `this.net.hostTime`, equal to
`performance.now()` offline and on the host). It is also exactly what `PlaySequence{startTick}` needs, so building one
builds the other.

**Live streams.** A live HLS/DASH stream cannot be "synced" by seeking. Peers can only align to the stream's
program-date-time or accept the edge, so a synced live stream means synced *source and play state*, not frame lock.

**Camera and screen capture.** These are inherently local. Sharing them across NetSync would mean WebRTC, which is out
of scope. Video media is client-side only; the host never decodes. Vocabulary: host, peer, link, synced.

### Gaps
- Not read: `src/netsync/sync/syncHost.ts`, to see whether node *declared properties* (not script fields) can be
  synced, which would let a VideoNode's state sync without a script.

---

## 9. Render-layer naming and the existing "layers", and a settings model

### Takeaway
"Layer" is heavily overloaded in Cleo. **Collision layers** own the name everywhere a user picks layers:
- a 16-entry named table in `ProjectSettings.collisionLayers`, edited at **Options ▸ Project ▸ Layers**;
- script tokens `LayerName` and `CollisionMask`;
- property kind `'layers'`;
- camera rig "Blocked by" / "See through", sound occlusion "Blocked by", 2D AI "Sees layers".

Terrain, foliage, tilemap, parallax, animation, behaviour, exposure, mixer-snapshot and the DOM UI "layer" also use the
word, and the renderer already splits scene from an editor "overlay layer". Nodes also have free-form **groups**.

A render-layer feature therefore needs a distinct name and its own named table beside collision layers, for example
`renderLayers: string[]` in settings.json with "Render layers" and "Light layers" sections on the same Layers page, plus
a separate property kind. It must not reuse `LayerName` or `CollisionMask`.

### Cited Findings
**Collision layers** **[pre]**
- 16 layers, "Jolt and Rapier pack a body's layer and mask into 16 bits each". The engine's four (Default, Ragdoll, See
  Through, No Camera) are fixed. `LAYER_NAME_MAX = 32`. Defaults: camera Blocked by = all but See Through and No Camera
  (`src/physics/collisionLayers.ts:1-46`). Helpers `layerBit`, `singleLayerOf`, `layerLabel`, `layerByName`,
  `layerLabelsOf` (:49-104).
- Settings: `collisionLayers: string[]` "one table for its 3D and its 2D physics alike (Options ▸ Project ▸ Layers) …
  an application's scripts find layers by them (`physics.layer('Enemies')`)"
  (`applications/studio/src/features/options/projectSettings.ts:203-208`). Parsed to exactly 16 with the first four
  fixed (:424-433). Defaults (:440-449). Published as `config.physics.layers` (:629-633).
- On disk: `examples/dungeon/ProjectSettings/settings.json` keys `version, engine, publish, identity, features, addons,
  saves, collisionLayers, netsync`; `collisionLayers = ['Default','Ragdoll','See Through','No Camera','',…]` (read with
  Python). Other files in that folder: `input.json`, and `audio.json` in `examples/sandbox/ProjectSettings/`.
- UI: the Options page `{ value: 'layers', label: 'Layers', doc: 'studio/options#layers', render: () => <CollisionLayersPage/> }`
  (`applications/studio/src/features/options/ProjectOptionsPanel.tsx:42`). The page is one `Section title='Collision
  layers'` of 16 `TextInput`s (:57-82). Docs: `docs/studio/options.md:526-530` ("### Layers").
- Pickers: `LayerDropdown`/`LayerMaskDropdown` read `projectSettings.collisionLayers`
  (`applications/studio/src/features/nodeInspector/physicsEditors/layerPickers.tsx:5-13`).
- Declared uses:
  - camera rig `collisionLayers` label 'Blocked by', `seeThroughLayers` label 'See through'
    (`src/properties/cameras.ts:79-80`);
  - sound `occlusionLayers` 'Blocked by' (`src/properties/effects.ts:55`);
  - 2D AI `perceptionLayers` 'Sees layers' (`src/properties/gameplay.ts:136`);
  - `layer` on colliders and sprites (`src/properties/physics.ts:26,45`; `sprites.ts:85,138`).
- Script and type tokens: `LayerName` "A collision layer name" (`src/core/scripting/fieldTypes.ts:147-148`); kind
  `{ kind: 'layers'; mask?: true }` printed `CollisionMask`/`CollisionLayer` (`src/core/properties/types.ts:50,145,248,268`).

**Other "layers"** **[pre]**
- Terrain paint layers (`src/terrain/terrain.ts:40` `TerrainLayer`; `src/terrain/terrainLayerStack.ts:34,47`).
- Foliage layers (`src/graphics/render/foliageLayers.ts:1-13`; `src/terrain/foliage.ts:501`).
- Tilemap layers (`src/graphics/tilemap/tilemapLayer.ts:76`).
- The `parallaxLayer` node (`src/core/scene/nodes/nodeType.ts:14`; `src/properties/twoD.ts:46`).
- Animation layers (`src/animation/animator.ts:729`; Studio `animationCards.ts:12` `layerNames`).
- Behaviour layers (`src/core/control/behavior.ts:108`).
- Exposure layers (`src/graphics/exposureBlend.ts:25`).
- Mixer snapshot layers (`src/audio/snapshots.ts:17`).
- The DOM UI layer (`UILayer.tsx`, `data-cleo-ui-layer` at :346; `UI_LAYER_SELECTOR`, `uiElementCapture.ts:14`).
- The editor **overlay layer** (`src/core/scene/editorNodes.ts:3-13`, `markEditorOnly` :22-25).
- Sequencer *tracks* are not called layers (`src/sequencer/types.ts:298-300`).
- Groups: `Node.groups`, `addToGroup`, `isInGroup`, `setGroups` (`src/core/scene/nodes/node.ts:250,1183,1305-1307,1833-1864`).
  `scene.nodesInGroup(name)` (`src/core/scene/scene.ts:1346-1352`). Docs "## Groups" (`docs/scripting/node-api.md:157-174`).
  Data Binding "Match in … A group" (`docs/studio/data.md:67`).

### Inferences
**Name.** Avoid bare "Layers". Candidates:
- "Render layers" (node: *Render layers*; camera: *Renders*; light: *Lights*);
- "View layers";
- "Visibility layers".

Avoid "Lighting channels" vs "Light layers" ambiguity by using one table for both: "Render layers", where a light
chooses which render layers it lights, as in Godot's cull mask on VisualInstance3D / Light3D and Unity's Rendering
Layers. That is one table, three masks (node membership, camera visibility, light affect), and it covers the IR example:
1. Put the IR light on render layer "IR".
2. The night-vision camera renders all layers plus "IR".
3. Normal cameras exclude "IR" from the lights they accept.

A camera therefore needs a *light* mask distinct from its *object* mask, unless the light's own membership is filtered
by the camera's object mask (Godot-style). That is a renderer decision for the other researcher.

**Settings model.**
- A `renderLayers: string[]` (32 entries; no physics 16-bit limit) in `ProjectSettings`, with `parseRenderLayers`
  modelled on `parseCollisionLayers` and the first one fixed as "Default".
- Published as `config.render.layers` (or `config.renderLayers`). If the player reads it, publish is a contract bump.
- A second `Section title='Render layers'` on the existing Layers options page.
- A property kind `{ kind: 'layers', table: 'render', mask?: true }` (or a new kind `'renderLayers'`) printed as
  `RenderLayerMask`, a script token `RenderLayerName`, and a `renderLayer('Night vision')` lookup.

**Not groups.** Groups are unbounded strings, so a renderer cannot test them per draw as a bitmask. Layers should stay
bits, with groups for script selection.

**Inheritance.** Should a child inherit its parent's render-layer mask? Cleo's `visible` is branch-wide (`node.ts:2916`),
so an "inherit" default with per-node override would match user expectation. This is a design choice, not existing
behaviour.

### Gaps
- Not checked: whether any renderer pass already filters by a node bitmask beyond `isEditorOnlyNode` (renderer
  researcher).

---

## 10. Docs conventions and the rules a new feature must follow

### Takeaway
The repo has no CLAUDE.md or CONTRIBUTING file, and `REQUIREMENTS.md` is a system-requirements page. The rules a
feature must follow are enforced by tests and code conventions:
- declared rows need docs rows;
- decorators need docs;
- public exports are classified in `publicApi.json`, with new ones `@experimental`;
- WebGL and WebGPU code only under `src/graphics/rhi/`;
- no wall-clock reads in `src/graphics/`;
- node types may be added but never renamed;
- optional features are catalog entries that strip at publish;
- shaders are prepared before a project opens only for what it uses;
- features ship with a CHANGELOG entry and docs pages (studio, scripting, reference).

### Cited Findings
- No `CLAUDE.md` in the repo, at depth 3 or less, and no `CONTRIBUTING*` under the root or `applications/` (`find`).
  `REQUIREMENTS.md:1-10` defines statement kinds Required, Measured and Recommended for platform requirements.
  §6 Published games lists browser APIs used (:210-244) **[pre]**.
- Docs layout:
  - `docs/README.md` routes to the Editor guide (`docs/studio/`), the Scripting guide (`docs/scripting/`) and
    Reference (`docs/reference/node-types.md` etc.);
  - the Studio page table includes "Assets … all 18 asset kinds" (`docs/README.md:1-40`), which is stale against 31
    kinds;
  - `docs/reference/node-types.md:1-7`: "Adding one is safe; renaming one breaks existing saves". Its `NodeType` block
    and "eleven types" (:10-24) are stale against `src/core/scene/nodes/nodeType.ts:10-18`.

  **[pre]**
- Test-enforced rules:
  - `applications/studio/tests/declaredProperties.test.ts:8-11,46` (docs row per declared label);
  - `tests/decoratorDocs.test.ts` (exists);
  - `tests/publicApi.test.ts` + `docs/design/public-api.md:9-33`;
  - `tests/rhiIsolation.test.ts:4-10`: "WebGL and WebGPU live in `src/graphics/rhi/webgl2/` and `src/graphics/rhi/webgpu/`,
    and nowhere else". Rules in `tests/helpers/rhiBoundary.ts:17-27` include `gl.`, `getContext('webgl2')`,
    `GPUTextureUsage`, `navigator.gpu`;
  - `tests/renderClockIsolation.test.ts` (`src/graphics/render/renderClock.ts:9-11`);
  - `applications/studio/tests/assetEdgeCoverage.test.ts`.

  **[pre]**/**[new]**
- Feature catalog rules: strip at publish, `experimental` label "Only a label … it switches nothing on or off"
  (`src/modules/catalog.ts:1-17,66-72`) **[pre]**.
- UI chrome style: `ACTIVE_TINT = 'bg-accent/20 text-accent-fg ring-1 ring-inset ring-accent/40'`
  (`applications/app-kit/src/ui/activeStyles.ts:8`). Inspector cards are `Collapsable title icon persistKey`
  (`LightEditor.tsx:60`). Options pages carry a `doc` anchor (`ProjectOptionsPanel.tsx:42`) **[pre]**.
- Shader preparation: `Renderer.prepareShaders` (`renderer.ts:1120`) and `programUsage` by serialized node type
  (`src/graphics/programUsage.ts:255-257`); program classes core, feature and editor (`src/graphics/programClass.ts:1-12,74`)
  **[unchanged]**.
- Each feature commit updates CHANGELOG and docs, for example `58206bcd`: `CHANGELOG.md`, node files, catalog, player
  contract, docs (`git show --stat 58206bcd`). The MCP agent catalog lists node types
  (`applications/mcp/src/catalog.mjs`, touched by `1d08c57d`, `55886134`) **[pre]**.
- User memory rules on this machine: "multiplayer is "NetSync" over WebTransport; avoid replication/replica/mirror
  terms" and "cleo commits omit the Co-Authored-By trailer" (`C:/Users/ariel/.claude/projects/c--Users-ariel-Desktop-cleo/memory/MEMORY.md`).

### Inferences
**Rules for video.**
- Upload code (`copyExternalImageToTexture`, `importExternalTexture`, `texImage2D(video)`) must live in the RHI; the
  node and UI code only hand a `TexImageSource` or `VideoFrame` to `Texture.uploadSource`.
- Movie-time frame selection must read `renderNow()` or the movie clock, not `performance.now()`, if it sits under
  `src/graphics/`.
- Any `'video'`/`'renderTarget'` program goes into `programUsage` so published players prepare it. Editor-only preview
  programs must not be needed at runtime: `referenceBackdrop` is `editor` class, so Creator's backdrop path cannot be
  reused in players as is.
- New user-visible concepts need:
  - `docs/studio/<video>.md` and the Layers section in `docs/studio/options.md`;
  - `docs/scripting/rendering.md` or `audio.md` sections;
  - `node-types.md` entries;
  - docs rows for each declared label;
  - `REQUIREMENTS.md` rows for codec and HTML-in-Canvas or WebCodecs platform needs;
  - a CHANGELOG entry;
  - a player-contract note if anything new is packed.

### Gaps
- The prior audit's memory-note rules (icon-only chrome with tooltips, joined button strips, no emoji, inspector card
  standard, editor-consumes-dist) cannot be re-read on this machine. They are not in the repo or in this machine's
  memory folder. Only `ACTIVE_TINT` and the Collapsable card pattern were confirmed in code.
