# Render-to-texture techniques and cost-control policies (survey for Cleo render targets)

Scope: techniques, costs and policies for scene-capture views rendered into textures (monitors, mirrors and planar reflections, portals, minimaps, UI model previews, real-time cube captures, paint/sim targets). Per-engine API surfaces and Cleo's own source are out of scope. Today is 2026-12-03. "Anecdotal" marks forum and community evidence. "Unverified" marks a claim I could only see in a search-engine summary, not on the page itself.

## 1. Planar reflections: reflected camera, clipping, culling flip, resolution, blur, distortion, shipped practice, costs, and when engines prefer SSR or probes

### Takeaway
A planar reflection is a full second scene render from a camera mirrored about the plane. Engines clip everything behind the plane with Lengyel's oblique near plane (Unity BoatAttack, three.js WebGL and WebGPU reflectors, Sebastian Lague's portals). They flip winding, render at 1/3 to 1/2 resolution with a LOD bias, and turn off shadows, fog and occlusion culling in the reflection. Unreal's own guidance is to budget about half the frame for it and treat one reflection as possibly too many. Measured cost ranges from 1.67 ms on light mobile-class content to 23 ms on a dynamically lit open world. Cheaper constrained alternatives such as pixel-projected reflections (0.95 ms at 4K on a GTX 1070) exist, but they cannot do glossy or normal-mapped surfaces.

### Cited Findings
**Building the reflected camera**
- BoatAttack (Unity URP water sample) builds a Householder reflection matrix from the plane `(n, d)`, with `d = -dot(n, pos) - clipPlaneOffset`. The diagonal entries are `1 - 2*n_i*n_i`, the off-diagonal entries `-2*n_i*n_j`, and the translation `-2*d*n_i`. It is applied as `reflectionCamera.worldToCameraMatrix = realCamera.worldToCameraMatrix * reflection`. — [BoatAttack PlanarReflections.cs](https://github.com/Unity-Technologies/BoatAttack/blob/master/Packages/com.verasl.water-system/Scripts/Rendering/PlanarReflections.cs)
- three.js `Reflector` (WebGL) does not use a reflection matrix. It mirrors the eye position across the plane (`view.reflect(normal).negate()` plus the reflector's position), reflects the look target and up vector, then calls `lookAt`. It copies the main projection and negates the horizontal offset terms (`elements[8]` and `elements[12]`) because the image is mirrored. — [three.js Reflector.js](https://github.com/mrdoob/three.js/blob/dev/examples/jsm/objects/Reflector.js)
- three.js `Reflector` also builds a `textureMatrix` (0.5 scale/bias × reflection projection × reflection view × reflector world) that maps the mirror surface into the reflection texture. This is projective texturing, the alternative to screen-space UVs. — [three.js Reflector.js](https://github.com/mrdoob/three.js/blob/dev/examples/jsm/objects/Reflector.js)

**Clipping geometry behind the plane: three options**
- **Oblique near plane (Lengyel).** The near plane is replaced by the mirror plane given in camera space. The method requires the camera to be on the plane's negative side (w < 0). Q is the clip-space corner opposite the plane, `(sgn(c.x), sgn(c.y), 1, 1)`, transformed by the inverse projection: `q.x = (sgn(c.x)+M[8])/M[0]`, `q.y = (sgn(c.y)+M[9])/M[5]`, `q.z = -1`, `q.w = (1+M[10])/M[14]`. Then `c' = c * (2/dot(c,q))`, and the third row becomes `(c'.x, c'.y, c'.z + 1, c'.w)`. The far plane is moved so the frustum keeps "the best shape possible". The method works with standard and infinite perspective projections. The published code is OpenGL (−1..1 depth). — [Lengyel, Oblique near-plane clipping code](http://www.terathon.com/code/oblique.html)
- The WebGPU-era three.js `ReflectorNode` applies the same Lengyel row replacement but branches for the WebGPU 0..1 depth convention: `projectionMatrix.elements[10] = (renderer.coordinateSystem === WebGPUCoordinateSystem) ? ... : ...`. The WebGL `Reflector` has a separate orthographic branch (`elements[10] = c.z - clipBias`, `elements[14] = c.w - 1`) and adds a `clipBias` term. — [three.js ReflectorNode.js](https://github.com/mrdoob/three.js/blob/dev/src/nodes/utils/ReflectorNode.js); [three.js Reflector.js](https://github.com/mrdoob/three.js/blob/dev/examples/jsm/objects/Reflector.js)
- BoatAttack offsets the clip plane by `m_ClipPlaneOffset = 0.07` (and a hard-coded 0.1 world-up offset) and calls `realCamera.CalculateObliqueMatrix(clipPlane)`. Small offsets like this hide seams where geometry touches the water. — [BoatAttack PlanarReflections.cs](https://github.com/Unity-Technologies/BoatAttack/blob/master/Packages/com.verasl.water-system/Scripts/Rendering/PlanarReflections.cs)
- Sebastian Lague's portal code uses an oblique plane with `nearClipOffset = 0.05`. When the plane is closer to the camera than `nearClipLimit = 0.2`, it falls back to the normal projection to avoid artifacts. — [SebLague/Portals Portal.cs](https://github.com/SebLague/Portals/blob/master/Assets/Scripts/Core/Portal.cs)
- **Discard.** The Khronos Vulkan "Simple Engine" tutorial clips with a per-fragment test instead: "A simple dot(product) with world position lets us discard fragments 'behind' the plane in the mirror pass." — [Vulkan tutorial: Planar Reflections](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Advanced_Topics/Planar_Reflections.html)
- **User clip distances.** WebGPU has an optional `clip-distances` feature: request the device feature, add `enable clip_distances;` in WGSL, and write the `clip_distances` built-in array from the vertex shader. Chrome 131 introduced it. The blog post's flag requirement changed between revisions ("WebGPU Developer Features", later "Unsafe WebGPU Support"). An Intent to Ship was filed in September 2024. — [Chrome: New in WebGPU 131](https://developer.chrome.com/blog/new-in-webgpu-131); [Intent to Ship: WebGPU Clip Distances](https://groups.google.com/a/chromium.org/g/blink-dev/c/_eetFP94I8c)
- Unreal clips planar reflections with a global clip plane. It must be enabled project-wide ("Support global clip plane for Planar Reflections") and needs an editor restart. Its cost is not quantified on the page. — [Unreal: Planar Reflections](https://dev.epicgames.com/documentation/en-us/unreal-engine/planar-reflections-in-unreal-engine)

**Winding and culling flip**
- A mirror transform flips triangle winding. BoatAttack sets `GL.invertCulling = true` around the reflection render. The Vulkan tutorial flips culling, or sets `cullMode = none`. — [BoatAttack](https://github.com/Unity-Technologies/BoatAttack/blob/master/Packages/com.verasl.water-system/Scripts/Rendering/PlanarReflections.cs); [Vulkan tutorial](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Advanced_Topics/Planar_Reflections.html)
- Unreal offers "Render Scene Two-Sided" to hide clipping artifacts. The water plane should then be added to Hidden Actors. — [Unreal: Planar Reflections](https://dev.epicgames.com/documentation/en-us/unreal-engine/planar-reflections-in-unreal-engine)

**Resolution, format, LOD and feature reduction**
- BoatAttack reflection scales: Full 1, Half 0.5, Third 0.33 (the default), Quarter 0.25, multiplied by the render scale. Format is `RGB111110Float` HDR with 16-bit depth. During the reflection render it sets `QualitySettings.maximumLODLevel = 1` and `lodBias *= 0.5`. It turns off shadows (`renderShadows = false` by default), fog ("fog is incorrect with the projection"), occlusion culling, and the colour and depth texture requirements. It raises a global `_PLANAR_REFLECTION_CAMERA` keyword so shaders can simplify. — [BoatAttack](https://github.com/Unity-Technologies/BoatAttack/blob/master/Packages/com.verasl.water-system/Scripts/Rendering/PlanarReflections.cs)
- three.js `Reflector` defaults to a 512×512 render target, half-float, with 4× MSAA. `ReflectorNode` sizes its target from the drawing buffer × `resolutionScale` (default 1) and uses half-float with optional MSAA `samples`. — [Reflector.js](https://github.com/mrdoob/three.js/blob/dev/examples/jsm/objects/Reflector.js); [ReflectorNode.js](https://github.com/mrdoob/three.js/blob/dev/src/nodes/utils/ReflectorNode.js)
- Unreal planar reflection settings:
  - "Screen Percentage" downsamples the reflection.
  - "LOD Distance Factor" above 1 makes the capture use lower LODs.
  - "Extra FOV" adds render-thread and GPU cost.
  - "Distance/Angle from Plane Fadeout" limits where the reflection applies.
  - Scene triangles and draw calls "do not scale with Screen Percentage".
  
  — [Unreal: Planar Reflections](https://dev.epicgames.com/documentation/en-us/unreal-engine/planar-reflections-in-unreal-engine)
- HDRP planar probe: resolution is a quality tier or a custom value, and 0 disables the probe at that quality level. It has its own Custom Frame Settings, Culling Mask, Use Occlusion Culling, Near/Far clip, and a Fade Distance. — [HDRP Planar Reflection Probe](https://docs.unity3d.com/Packages/com.unity.render-pipelines.high-definition@17.0/manual/Planar-Reflection-Probe.html)

**Blur for rough surfaces and normal-map distortion**
- Unreal: "Prefilter Roughness" blurs the reflection ("larger values have a larger GPU cost") and "Prefilter Roughness Distance" sets where that roughness is reached. "Normal Distortion Strength" distorts the lookup using surface normals. — [Unreal: Planar Reflections](https://dev.epicgames.com/documentation/en-us/unreal-engine/planar-reflections-in-unreal-engine)
- HDRP: "Rough Reflections" is on by default. Turning it off makes the probe a perfect mirror and "avoids rough-reflection processing", which is recommended for surfaces with smoothness and metallic at 1. — [HDRP Planar Reflection Probe](https://docs.unity3d.com/Packages/com.unity.render-pipelines.high-definition@17.0/manual/Planar-Reflection-Probe.html)
- HDRP planar probes live in an atlas with "Reflection 2D Atlas Last Valid Planar Mip" padding ("Values above 0 can blur the probe texture too much"). So roughness is served from the mip chain inside an atlas. — [HDRP Asset](https://docs.unity3d.com/Packages/com.unity.render-pipelines.high-definition@17.0/manual/HDRP-Asset.html)
- three.js `ReflectorNode` exposes `generateMipmaps` for blurred sampling but has no roughness-specific logic. The Vulkan tutorial only dims the reflection by roughness today and lists "a roughness-aware blur of the reflection texture (mip chain or separable blur)" as future work. — [ReflectorNode.js](https://github.com/mrdoob/three.js/blob/dev/src/nodes/utils/ReflectorNode.js); [Vulkan tutorial](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Advanced_Topics/Planar_Reflections.html)

**Measured costs**
- Unreal, Kite demo (fully dynamic lighting and shadowing): about 31 ms with planar reflections off. With them on, the page gives 29.19 ms for the scene plus "an additional 23.07 ms" for the reflection, about 52 ms in total. The cost is attributed to dynamic lighting and shadowing. The page does not state the hardware. — [Unreal: Planar Reflections](https://dev.epicgames.com/documentation/en-us/unreal-engine/planar-reflections-in-unreal-engine)
- Unreal, Infinity Blade Elven Ruins (mobile-style assets): about 11 ms off, plus about 1.67 ms for the planar reflection, about 13 ms in total. — same source
- Unreal guidance: the whole scene renders twice, so "budget half your frame time" on the render thread and GPU. "One is often already too many." Size the actor so it can be culled. — same source
- Babylon.js forum: one user's frame rate dropped from about 35 FPS to 10 FPS after adding a MirrorTexture (anecdotal). — [Babylon forum](https://forum.babylonjs.com/t/mirror-texture-performance-issue-fps-drops/18752)
- GTA V redraws the scene for the ocean reflection: "650 draw calls into a tiny 240x120 texture". — [Courrèges, GTA V graphics study](https://www.adriancourreges.com/blog/2015/11/02/gta-v-graphics-study/)

**Shipped games and alternatives**
- Glacier (Hitman series, 007 First Light) uses true planar reflections on mirrors, per PC Games Hardware. An IOI interview headline reads "If A Game Wants Mirrors It Has To Be Prepared To Make A Big Technical Commitment". The article body is paywalled, so no numbers were seen. — [PCGH 007 First Light tech test](https://www.pcgameshardware.de/007-First-Light-Spiel-75274/Specials/Release-Test-Benchmarks-Review-1537195/2/); [Aftermath interview](https://aftermath.site/bond-007-first-light-mirrors-reflections-interview/)
- Pixel-projected reflections (Cichocki, SIGGRAPH 2017 Advances, presented as private research) are a constrained SSR. They scatter colour into artist-authored rectangular reflector areas. Measured on a GTX 1070 at 4K with full-resolution reflections:
  - brute-force SSR: 20.6 ms
  - low-quality SSR: 0.95 ms (bad at depth discontinuities)
  - Hi-Z SSR: 3.2 ms (+0.35 ms for Hi-Z build)
  - PPR: 0.95 ms
  
  Limits: non-glossy only, planar only, no native normal maps. Off-screen content is still missing, as with any SSR. — [Cichocki, Optimized pixel-projected reflections](https://www.advances.realtimerendering.com/s2017/PixelProjectedReflectionsAC_v_1.92_withNotes.pdf)
- SSR is "much more efficient" but "much less reliable" because it cannot reflect off-screen objects. Planar reflections fix that at higher cost. In Unreal, planar reflections composite with Reflection Captures, so they need Lumen GI and Reflections off. — [Unreal: Planar Reflections](https://dev.epicgames.com/documentation/en-us/unreal-engine/planar-reflections-in-unreal-engine)
- The same PPR notes say SSR is "often performed at half resolution" [citing Wronski14] and normally falls back to reflection probes for missing data [Valient13]. — [Cichocki 2017](https://www.advances.realtimerendering.com/s2017/PixelProjectedReflectionsAC_v_1.92_withNotes.pdf)

### Inferences
- For Cleo, the oblique near plane is the portable default. It works identically on WebGL2 and WebGPU, needs no shader variants, and three.js already ships a WebGPU 0..1 depth version. WebGPU `clip-distances` is optional and not universally available, and every material's vertex shader would have to write the distance. A fragment `discard` defeats early-Z, which a deferred G-buffer pass relies on. Keep discard only as a fallback, for example near the 0.2-unit "plane too close" case Lague handles by reverting to the normal projection.
- The oblique plane tilts the far plane, which costs depth precision (Lengyel's full paper covers this, but I did not fetch it). With reversed-Z or an infinite far plane the loss differs. Cleo should test this against its own depth convention.
- A sensible quality ladder from the cited practice: 1/3 to 1/2 resolution, LOD bias ×0.5, no fog and no volumetrics, shadows reused or off, no occlusion queries, no SSR or SSIL inside the reflection, and roughness from a mip chain. Reserve full planar rendering for mirrors and calm water, and use SSR plus probes for floors.
- PPR-style scatter is a credible cheap tier for flat glossy floors in a deferred renderer that already has depth and colour. Its limits (no gloss, no normal maps) suit polished floors and puddles better than water.

### Gaps
- I did not verify Lengyel's paper text on depth-precision loss or the D3D/WebGPU 0..1 derivation. Only the OpenGL code page was read; three.js shows the WebGPU branch exists.
- Unreal's Kite and Elven Ruins measurements have no hardware stated in what I saw. The global-clip-plane base-pass overhead is not quantified on the page.
- No primary technical talk on Hitman/Glacier mirrors was found (interview paywalled). No Hitman numbers are available.
- I found no shipped-game data on reflection update rates other than "every frame" and CryEngine's distance factor (see Q6).

## 2. Portals: render-to-texture vs stencil, recursion limits, oblique clipping, lighting/exposure across the portal, seamless teleport, postmortems

### Takeaway
Valve's Portal games use stencil-based recursion in the back buffer, which needs no texture memory and gives uniform AA. Only about two real recursion levels are rendered, and deeper levels are faked by copying the second layer. Texture-based portals are simpler, "simplest at depth 1", but memory grows quickly with recursion and they suffer AA and resolution mismatches. A robust texture-portal implementation needs oblique clipping at the destination portal, a screen mesh thick enough to survive the near plane, teleport on sign change of the side test, sliced clone rendering for objects straddling the portal, and a visibility and overlap test before each recursion step.

### Cited Findings
- **Valve, stencil vs texture** (CS50 lecture by Valve's Dave Kircher and Tejeev Kohli, "Portal Problems"):
  - Texture: "Separate textures per portal view (recursion gets big fast)". Views are drawn deepest first (painter's algorithm), antialiasing doesn't work well, and the approach is simplest at depth 1.
  - Stencil: "Renders entire frame in the back buffer; no texture memory needed". Quality is uniform, and portal recursion happens after opaque geometry but before transparent geometry.
  
  — [CS50 Games 2018, Lecture 11 notes](https://cs50.harvard.edu/games/2018/notes/11)
- Recursion in Portal is triggered "only once for a portal within a portal", so the first two layers are real. "All further 'layers' of the portal loops were fake – merely copies of the second layer". The notes call this approximation "not perfect". — [CS50 notes](https://cs50.harvard.edu/games/2018/notes/11)
- Objects straddling a portal: duplicating the geometry at the other portal produced copies sticking out of both sides. The fix was to treat portals as "Clip Planes" so only one side renders. Lasers are split into two segments at the portal. — [CS50 notes](https://cs50.harvard.edu/games/2018/notes/11)
- `r_portal_stencil_depth` is the Source cvar for stencil recursion depth. A community report says noclip forces it to 1, and that the cap speeds rendering and helps with the "five-portal problem" (anecdotal). A Steam user fixed a rendering glitch by setting it to 2 (anecdotal). — [thinking.withportals forum](https://thinking.withportals.com/forum/topic/question-about-portal-depth-with-noclip-t10073); [Steam discussion](https://steamcommunity.com/app/620/discussions/0/4631484492942464350)
- An 8-bit stencil buffer allowed "only four levels of portals" in one student implementation (anecdotal). — [RPI student project](https://www.cs.rpi.edu/~cutler/classes/advancedgraphics/S21/final_projects/metzlr.pdf)
- A Godot developer called texture-based recursive portals conceptually simple "but hella expensive", referencing Kircher's comparison (anecdotal). — [Godot forum](https://forum.godotengine.org/t/how-can-i-improve-my-recursive-portals-system/108815)
- **Sebastian Lague's texture-portal recipe** (Unity, MIT):
  - Recursion: `recursionLimit = 5`. Poses are computed outward and rendered deepest first.
  - Visibility: early-out if the linked portal's screen isn't visible to the player camera. Recursion stops once the two screens' bounds no longer overlap from the portal camera's view.
  - Clipping: oblique near plane with offset 0.05, falling back to the normal projection under 0.2.
  - Screen thickness: the screen mesh is thickened to the near-plane corner distance `|(halfW, halfH, near)|` and offset toward the camera side, so walking through never clips the plane.
  - Teleport: triggered when the sign of `dot(offset, portal.forward)` flips between frames. A graphics clone keeps the old pose for that frame.
  - Slicing: slice parameters (centre, normal, offset) on the original and clone materials clip the part behind the portal.
  - Render target: screen-sized `RenderTexture`, recreated only on resize.
  - Self-hiding: the portal screen switches to shadows-only during its own render, and the linked screen's display is masked.
  
  — [SebLague/Portals Portal.cs](https://github.com/SebLague/Portals/blob/master/Assets/Scripts/Core/Portal.cs); [Coding Adventure: Portals video](https://www.youtube.com/watch?v=cWpFZbjtSQg)
- Unreal's `USceneCaptureComponent2D` has `bEnableClipPlane`, "useful for portals". — [UE API: USceneCaptureComponent2D](https://dev.epicgames.com/documentation/en-us/unreal-engine/API/Runtime/Engine/USceneCaptureComponent2D)
- Community portal guidance (anecdotal):
  - Deactivate portals the player can't currently see.
  - Render recursive portals innermost first.
  - Screen-sized render targets can't use compression, which makes sampling expensive when a portal fills the view.
  - A 2026 arXiv study of VR portals found that each portal re-draws the scene for each eye.
  
  — [limdingwen, recursive portals in Unity](https://medium.com/@limdingwen_66715/multiple-recursive-portals-and-ai-in-unity-part-4-recursive-portal-rendering-d141c8bcc45b); [UdonPortals performance wiki](https://github.com/aurycat/UdonPortals/wiki/Performance-and-Optimization); [AIXR article](https://aixr.org/?p=4472); [arXiv 2601.20722](https://arxiv.org/abs/2601.20722v1)

### Inferences
- For Cleo's deferred, TAA-based pipeline, stencil portals are awkward. The nested view would need its own G-buffer region, lighting, SSR/SSIL inputs and TAA history in the same targets. Stencil recursion is a forward-rendering-era technique, largely superseded in deferred and temporal engines by render-to-texture or by drawing the destination as part of the main view with a clip plane. Texture portals at depth 1, plus a cheap fake for deeper levels (reuse the previous level's texture, or the previous frame's texture), mirror Valve's "two real layers then copies" compromise.
- "Seeing into another place": if the destination lies in a different lighting environment (different GI volume, fog, sky, exposure), the portal view should be lit with the destination's local settings. It should be exposed with the main view's pre-exposure, so the brightness difference is physically visible (a dark room seen from a bright one looks dark) and matches the instant after teleport. Then TAA and auto-exposure history need not jump on teleport. This is an inference; no source found.
- Seamless teleport needs three things in the same frame: move the player, swap the camera, and reset or re-project temporal histories (TAA, SSR, SSIL, motion vectors, auto exposure). Otherwise there is one frame of smeared history. Lague avoids visual flicker with the thick screen and the clone pose. Temporal-history handling is not addressed there.

### Gaps
- I could not verify the full Kircher talk timings, Portal 2's exact recursion cap or stencil bit allocation, or how Valve handles lighting and exposure across portals. No source found.
- No Superliminal or Manifold Garden technical postmortem on portal rendering turned up. A search returned only general portal material.
- No measured ms cost per portal for texture vs stencil in a shipped game was found.

## 3. Security monitors, minimaps and UI previews: resolutions, update rates, LOD bias, reduced feature sets, stripped show flags and frame settings

### Takeaway
Shipped and engine practice converges on four things: small targets (128²–512², or a fraction of the screen), reduced update rates (render once, every Nth frame, on movement, or on demand), aggressive LOD and content reduction (scenery only, LOD bias), and per-capture feature switches (Unreal show flags, HDRP per-probe frame settings). Concrete public numbers are scarce. GTA V's per-frame cube capture (128² faces, about 30 draw calls each, scenery only) and its 240×120 water reflection are the best-documented shipped examples.

### Cited Findings
- **GTA V environment cubemap**:
  - "generated in realtime at each frame"
  - each face "rendered into a 128x128 HDR texture", about 30 draw calls per face
  - only terrain, sky and certain buildings, with very low-poly meshes and no characters or cars
  - converted to a dual-paraboloid map (2 × 128² hemispheres)
  
  — [Courrèges, GTA V graphics study](https://www.adriancourreges.com/blog/2015/11/02/gta-v-graphics-study/)
- GTA IV reportedly distorted meshes in a vertex shader to render the paraboloid directly. GTA V replaced that with cube render plus conversion, which marks the older approach as superseded. — [Courrèges, GTA V](https://www.adriancourreges.com/blog/2015/11/02/gta-v-graphics-study/)
- **Unreal scene capture controls**:
  - Capture Every Frame, Capture on Movement, Always Persist Rendering State
  - Max View Distance Override (cm), LOD Distance Factor
  - Primitive Render Mode (including a ShowOnly list) and Hidden Actors
  - Capture Sort Priority
  - Show Flag groups (General, Advanced, Post Processing, Light Types, Lighting Components, Lighting Features including SSR and DFAO) to strip features per capture
  
  — [Unreal: Planar Reflections (scene capture properties)](https://dev.epicgames.com/documentation/en-us/unreal-engine/planar-reflections-in-unreal-engine)
- **HDRP**: Reflection Probes are treated like Cameras, each with optional Custom Frame Settings. Defaults are separate for "Camera", "Realtime Reflection" and "Baked or Custom Reflection". "Baked Reflection Probes use the Frame Settings at baking time only." — [HDRP Frame Settings](https://docs.unity3d.com/Packages/com.unity.render-pipelines.high-definition@17.0/manual/Frame-Settings.html)
- HDRP does not apply post-processing to reflection probe captures, so effects are not applied twice (once in the probe, once in the camera that sees the reflection). Unverified: seen in a search excerpt of the HDRP docs. — [HDRP Reflection Probes Intro](https://docs.unity3d.com/Packages/com.unity.render-pipelines.high-definition@17.0/manual/Reflection-Probes-Intro.html)
- Planar probe update modes in HDRP: Every Frame, On Enable, and On Demand (`RequestRenderNextUpdate()`). — [HDRP Planar Reflection Probe](https://docs.unity3d.com/Packages/com.unity.render-pipelines.high-definition@17.0/manual/Planar-Reflection-Probe.html)
- **Unity realtime cube probes**:
  - Refresh: "On Awake" (once), "Every Frame" (optionally time-sliced), "Via Scripting"
  - Time slicing: "All Faces At Once" spreads an update "over nine frames", "Individual Faces" "updates over fourteen frames", "No Time Slicing" does it all in one frame
  
  — [Unity Manual: Reflection Probe](https://docs.unity.com/en-us/engine/current/manual/lighting-overview/reflections/class-reflection-probe)
- Babylon.js `RenderTargetTexture.refreshRate`: 0 renders once ("useful to improve performance if everything in your render is static"), 1 every frame, 2 every other frame, and so on. — [Babylon.js renderTargetTexture.d.ts](https://app.unpkg.com/@babylonjs/core@8.12.1/files/Materials/Textures/renderTargetTexture.d.ts)
- Babylon's FAST snapshot rendering (WebGPU render bundles) forces render targets to render every frame regardless of `refreshRate`, to keep pass/bundle topology consistent, per a Babylon contributor (anecdotal, but from a maintainer). — [Babylon forum](https://forum.babylonjs.com/t/is-it-intentional-that-the-shadow-map-refresh-rate-is-ignored-under-fast-snapshot-rendering/63523)
- Reduced-feature examples:
  - BoatAttack reflection: no shadows, no fog, no occlusion culling, LOD bias ×0.5, max LOD level 1, no colour/depth copies. — [BoatAttack](https://github.com/Unity-Technologies/BoatAttack/blob/master/Packages/com.verasl.water-system/Scripts/Rendering/PlanarReflections.cs)
  - three.js Reflector: no shadow-map re-render, XR disabled. — [Reflector.js](https://github.com/mrdoob/three.js/blob/dev/examples/jsm/objects/Reflector.js)
- **Minimap and top-down orthographic capture**: Tommy Tran's UE trail capture uses an orthographic scene capture looking straight down. The capture area is stored in a Material Parameter Collection so ground materials can project it, and the capture moves in pixel-sized steps to avoid blur (see Q7). The same snapping applies to a live minimap. — [Kodeco: Creating Snow Trails in UE4](https://www.kodeco.com/5760-creating-snow-trails-in-unreal-engine-4)

### Inferences
- Default secondary-view preset for Cleo monitors and minimaps:
  - no TAA (use MSAA or FXAA, or nothing at low resolution)
  - no motion blur, no SSR/SSIL/SSAO
  - no volumetric fog or clouds (sky or height fog only)
  - shadows reused from the main view or a single coarse cascade
  - LOD bias ≥ 2× (lower LODs), a capped draw distance, and a layer/ShowOnly mask
- UI model previews are best as isolated mini-scenes (own lights, own environment, ShowOnly list), rendered on demand when the model, pose or turntable angle changes.
- Minimaps are often better as a pre-rendered or baked top-down texture with live icons. A live orthographic capture is only worth it when the world changes, and then at low rate with texel-snapped movement.
- Reasonable starting update rates for Cleo: monitors every 2–4 frames, staggered round-robin; minimap on movement past a texel or at 5–10 Hz; UI previews on demand; cube captures time-sliced one face per frame. These are inferred from the Unity, Babylon and Unreal policies above. They are not measured numbers.

### Gaps
- No authoritative published resolutions or update rates for in-game security monitors were found. The Valve wiki pages for point_camera and func_monitor returned 403.
- No published list of exactly which Unreal show flags or HDRP frame settings are off by default for realtime reflections was found. The HDRP pages list the mechanism, not the defaults.

## 4. Temporal effects in secondary views (TAA, motion blur, SSR/SSIL history, auto exposure, motion vectors) at reduced or irregular rates

### Takeaway
Temporal effects need per-view persistent state: history colour, previous view-projection for velocities, exposure history, and any temporal GI accumulation. A capture that renders irregularly, or has no persistent state, gets either no history (aliasing, exposure snapping) or wrong history (smearing, blurring). Unreal makes this explicit with a per-capture view state that persists only when requested (`bAlwaysPersistRenderingState`). Shared scene-level temporal caches can even be corrupted by captures, as a 2026 Unreal 5.8 regression shows. Engines typically either keep separate per-view histories or skip temporal and post effects in captures (HDRP probes skip post).

### Cited Findings
- Unreal `bAlwaysPersistRenderingState`: "Whether to persist the rendering state even if bCaptureEveryFrame==false. This allows velocities for Motion Blur and Temporal AA to be computed." (Doc comment seen via search excerpt; the page returned 403 when fetched.) The planar reflection docs summarise it the same way. — [UE 4.27 API: bAlwaysPersistRenderingState](https://docs.unrealengine.com/4.27/en-US/API/Runtime/Engine/Components/USceneCaptureComponent/bAlwaysPersistRenderingState/index.html); [Unreal: Planar Reflections](https://dev.epicgames.com/documentation/en-us/unreal-engine/planar-reflections-in-unreal-engine)
- Users reported TAA and motion blur still not working in SceneCapture2D after a 4.17 fix. Manual (non-every-frame) captures needed the persist flag for TAA, motion blur and post-process materials (anecdotal). — [UE forum: TAA / Motion Blur in Scene Capture 2D (4.17)](https://forums.unrealengine.com/t/taa-motion-blur-in-scene-capture-2d-feature-is-not-working-in-4-17/397273)
- A UE user reports TSR heavily blurring a SceneCapture2D used as a remote camera feed (thread title, anecdotal). — [UE forum: TSR blurring scene capture](https://forums.unrealengine.com/t/im-using-a-scenecapture2d-to-a-render-texture-to-create-a-remote-control-camera-i-think-tsr-in-certain-situations-is-blurring-the-image-like-crazy-in-game-can-i-do-something-to-prevent-this/1734741)
- **Unreal 5.8.1 Lumen regression**: a SceneCaptureComponent2D with `bCaptureEveryFrame = true` and `bRenderInMainRenderer = false` nulls the scene-shared `FLumenSceneData::IndirectLightingAtlas` and `RadiosityNumFramesAccumulatedAtlas` every frame. The reporter says this "permanently resets Lumen Radiosity temporal accumulation for the main view", causing severe indirect-lighting flicker, visible in Lumen reflections on water. Epic (Alex Peterson, 15 September 2026) called it "an unintentional regression from 5.7", tracked as UE-396764. — [UE forum report](https://forums.unrealengine.com/t/scenecapturecomponent2d-destroys-shared-lumen-radiosity-atlases-every-frame-breaking-temporal-accumulation-in-the-main-view/2840275)
- HDRP skips post-processing (which includes exposure and tonemapping) in reflection probe captures to avoid double application (unverified search excerpt). It offers a per-probe "Multiplier" and a "Range Compression Factor", which divides the probe result to keep very bright or dark content from saturating. — [HDRP Reflection Probes Intro](https://docs.unity3d.com/Packages/com.unity.render-pipelines.high-definition@17.0/manual/Reflection-Probes-Intro.html); [HDRP Reflection Probe](https://docs.unity3d.com/Packages/com.unity.render-pipelines.high-definition@17.0/manual/Reflection-Probe.html)
- three.js `ReflectorNode` keeps a `WeakMap` from each main camera to its own virtual camera and render target, so per-camera state is isolated. It has no temporal history of its own. — [ReflectorNode.js](https://github.com/mrdoob/three.js/blob/dev/src/nodes/utils/ReflectorNode.js)

### Inferences
- Cleo needs a per-view "view state" object, keyed by capture ID and by consuming main camera for camera-dependent captures such as mirrors and portals. It holds TAA history, previous view-projection, SSR/SSIL history, the exposure value and frame counters, and it must never write to scene-shared temporal caches (GI probe accumulation, cloud reconstruction) from a capture. The Unreal Lumen bug is the cautionary example.
- With irregular rates (every Nth frame, round-robin), velocity and reprojection must use the previous *rendered* capture's matrices, and the history age is N frames. Moving objects then ghost more, so TAA feedback should be lowered or history rejected when the age exceeds a threshold. Simpler: disable TAA, motion blur, SSR/SSIL temporal filtering and auto exposure in low-rate captures, and use MSAA (WebGPU supports 4×) or FXAA.
- Mirrors and portals tied to the main camera update every frame anyway and can run full TAA with their own history. The reflected camera moves whenever the main camera moves, so their velocity has to be computed from the reflected previous matrix.
- Auto exposure: a capture should not run its own adaptation unless it is a "camera feed" meant to look like a separate camera. Even then it should keep its own adaptation state, or snap to a fixed EV, to avoid pumping when updated irregularly.
- TAA jitter: a capture must either apply no jitter or its own jitter sequence. Sampling a jittered capture without resolving it adds shimmer to in-world screens.

### Gaps
- No primary Epic documentation was found describing exactly which temporal features run in scene captures by default, or how eye adaptation behaves in captures. Only forum material and the flag comment exist.
- No published measurements were found of TAA quality or ghosting versus capture update interval.

## 5. Shadows, lighting, GI/probes and culling for extra views

### Takeaway
Directional cascades are fitted to the main camera's frustum slices. A capture looking elsewhere (security camera, minimap, portal destination) falls outside the main cascades, and its shadows will be missing or coarse unless it renders its own cascades, which is the main driver of capture cost in dynamic-light scenes (Unreal Kite: +23 ms). Common practice is to turn shadows off or reuse main shadow maps where the views overlap (mirrors, near portals), and to render a reduced cascade set for remote cameras. Each view needs its own frustum culling, and occlusion data (Hi-Z, queries) from one view is not valid for another.

### Cited Findings
- CSM partitions the camera frustum into subfrusta, and "each cascade's projection matrix is fit tightly around its corresponding subfrustum". "Fit to cascade" makes the orthographic projection "grow and shrink based on the orientation of the view frustum". So cascades depend on the specific camera. — [Microsoft: Cascaded Shadow Maps](https://learn.microsoft.com/en-us/windows/win32/dxtecharts/cascaded-shadow-maps)
- GTA V cascades: "4 shadow maps are generated into a 1024x4096 texture" with about 1000 draw calls, re-rendering the scene four times. That is the cost a second full cascade set would double. — [Courrèges, GTA V](https://www.adriancourreges.com/blog/2015/11/02/gta-v-graphics-study/)
- three.js Reflector sets `renderer.shadowMap.autoUpdate = false; // Avoid re-computing shadows` during the reflection pass, reusing the main view's shadow maps. — [Reflector.js](https://github.com/mrdoob/three.js/blob/dev/examples/jsm/objects/Reflector.js)
- BoatAttack's reflection camera defaults to `renderShadows = false`. — [BoatAttack](https://github.com/Unity-Technologies/BoatAttack/blob/master/Packages/com.verasl.water-system/Scripts/Rendering/PlanarReflections.cs)
- Unreal attributes the Kite demo's 23.07 ms planar cost to fully dynamic lighting and shadowing. "Stationary or precomputed lighting is more efficient." — [Unreal: Planar Reflections](https://dev.epicgames.com/documentation/en-us/unreal-engine/planar-reflections-in-unreal-engine)
- HDRP budgets shadows globally ("Maximum Shadow on Screen": a spot light uses 1, a point light 6, a directional light one per cascade) and has a separate "Cached Shadow Atlas" for OnEnable or OnDemand shadow updates. Probes are treated like cameras with their own frame settings. — [HDRP Asset](https://docs.unity3d.com/Packages/com.unity.render-pipelines.high-definition@17.0/manual/HDRP-Asset.html); [HDRP Frame Settings](https://docs.unity3d.com/Packages/com.unity.render-pipelines.high-definition@17.0/manual/Frame-Settings.html)
- **GI and probe reuse**:
  - HDRP planar probes choose which other reflection probes light the capture ("Probe Layer Mask") and which lights apply (Light Layer).
  - In Unreal, Lumen works in SceneCapture2D (not cube captures) in 5.3/5.4 only when enabled on the capture (anecdotal).
  - Planar reflections need Lumen off.
  
  — [HDRP Planar Reflection Probe](https://docs.unity3d.com/Packages/com.unity.render-pipelines.high-definition@17.0/manual/Planar-Reflection-Probe.html); [UE forum: Lumen and Scene Capture](https://forums.unrealengine.com/t/lumen-and-scene-capture/2074710); [Unreal: Planar Reflections](https://dev.epicgames.com/documentation/en-us/unreal-engine/planar-reflections-in-unreal-engine)
- **Culling per view**:
  - The Vulkan tutorial runs CPU frustum culling for both the camera and the mirrored camera.
  - BoatAttack disables occlusion culling for the reflection camera.
  - HDRP exposes "Use Occlusion Culling" per planar probe.
  - PPR notes that Hi-Z generation (0.35 ms at 4K) "could be shared" between algorithms of the same view.
  
  — [Vulkan tutorial](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Advanced_Topics/Planar_Reflections.html); [BoatAttack](https://github.com/Unity-Technologies/BoatAttack/blob/master/Packages/com.verasl.water-system/Scripts/Rendering/PlanarReflections.cs); [HDRP Planar Reflection Probe](https://docs.unity3d.com/Packages/com.unity.render-pipelines.high-definition@17.0/manual/Planar-Reflection-Probe.html); [Cichocki 2017](https://www.advances.realtimerendering.com/s2017/PixelProjectedReflectionsAC_v_1.92_withNotes.pdf)
- Shadow-map texel snapping: moving the light, or recomputing splits per frame, causes shimmer, so static cascade intervals and texel-sized increments are recommended. A capture that renders its own cascades only every Nth frame needs the same stabilisation. — [Microsoft: CSM](https://learn.microsoft.com/en-us/windows/win32/dxtecharts/cascaded-shadow-maps)

### Inferences
- **Mirrors and water**: the reflected frustum mostly covers world space near the main view, so reusing the main cascades is usually acceptable. Distant reflected content falls into the coarse cascades or outside them, so clamp to "lit" outside coverage.
- **Remote cameras, minimaps and other-place portals**: main cascades do not cover the view. The options are no sun shadows; one cascade fitted to the capture frustum at low resolution (for example 512²–1024²), cached and re-rendered only when the capture or casters move; or reusing a static, world-aligned cached shadow map of the area if Cleo has one.
- Hi-Z and occlusion results from the main view must not be used to cull a capture. A Hi-Z encodes one camera's depth, so occluders differ in another view. A low-rate capture can use its own previous Hi-Z only if the capture camera is static. Frustum culling per view is mandatory and cheap.
- GI probe volumes and baked probes are view-independent world data and can be sampled as-is by captures. Screen-space GI (SSIL) and SSR are view-dependent and should be off in captures.
- Captures must not update shared GI or cloud temporal accumulation (see Q4).

### Gaps
- I found no authoritative Unreal or HDRP documentation stating whether scene captures and planar probes render their own directional cascades or reuse the main ones by default, and at what resolution.
- No published ms cost for "own cascades per capture" vs "reused cascades" was found.

## 6. Cost-control policies: visibility-driven updates, screen-size thresholds, distance-based resolution, time slicing, per-frame budgets, render-once caching, invalidation, pooling/aliasing, mip cost

### Takeaway
The policies that recur across engines and shipped games:
1. Render only if the consuming surface is visible, faces the camera, and is near enough.
2. Cap the number of updates per frame and prioritise by distance or importance (Batman: 2 surfaces per frame, nearest first).
3. Update at a reduced or event-driven rate (once, on movement, on demand, every N frames, a distance-scaled factor).
4. Time-slice expensive captures (cubes over 9–14 frames in Unity).
5. Fix the memory with an atlas or pool and a max-on-screen cap (HDRP).
6. Alias transient targets in a frame graph.

Screen percentage cuts pixel cost but not draw-call or triangle cost (Unreal).

### Cited Findings
- **Visibility and facing tests**:
  - three.js Reflector skips the render when the camera is behind the mirror (`isFacingAway`) unless `forceUpdate`. `ReflectorNode` clears instead of rendering when facing away.
  - Lague skips when the linked portal screen isn't visible and stops recursion when the screen bounds stop overlapping.
  - The Vulkan tutorial: "Disable the mirror pass when the reflective surface isn't visible."
  - Unreal: "Size the actor so it can be culled when not visible."
  
  — [Reflector.js](https://github.com/mrdoob/three.js/blob/dev/examples/jsm/objects/Reflector.js); [ReflectorNode.js](https://github.com/mrdoob/three.js/blob/dev/src/nodes/utils/ReflectorNode.js); [Portal.cs](https://github.com/SebLague/Portals/blob/master/Assets/Scripts/Core/Portal.cs); [Vulkan tutorial](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Advanced_Topics/Planar_Reflections.html); [Unreal: Planar Reflections](https://dev.epicgames.com/documentation/en-us/unreal-engine/planar-reflections-in-unreal-engine)
- Unity's `OnWillRenderObject` "is called once per camera" that will render the object, and is documented as useful for "rendering reflection onto a render texture". This is the classic per-camera, visibility-gated mirror hook. — [Unity docs: MonoBehaviour.OnWillRenderObject](https://docs.unity.com/en-us/engine/6000.0/script-reference/unityengine/monobehaviour/onwillrenderobject)
- **Per-frame budget with priorities** (Batman: Arkham Origins snow):
  - Heightmaps are "Dynamically alloc/dealloc[ated] based on size, player/AIs and visibility".
  - Only "2 surfaces/frame" are rendered (tweakable) with "distance-based priorities", and the surface under Batman goes first.
  - Memory is reused from inactive heightmaps and unstreamed zones.
  - Total "< 1.0ms GPU on PS3/360" and "2 MB" memory.
  
  — [Barré-Brisebois, GDC 2014 slides](https://www.slideshare.net/colinbb/gdc2014-deformable-snow-rendering-in-batman-arkham-origins); [GDC Vault](https://www.gdcvault.com/play/1020177/Deformable-Snow-Rendering-in-Batman)
- **Distance-scaled update rate (CryEngine 3)**: `r_WaterUpdateFactor` is a distance-based factor controlling how often the water reflection texture refreshes (documented default 0.01; 0 forces every-frame updates). `r_WaterReflectionsQuality` selects reflection content from terrain only (0) to everything (3). Unverified: from a search summary of the CryEngine doc page, whose body I could not load. A forum post claims the default was 1 in its version, so the sources conflict. — [CryEngine 3 docs: Water Shader](https://www.cryengine.com/docs/static/engines/cryengine-3/categories/1114113/pages/1048756); [AWS re:Post thread](https://repost.aws/questions/QUs9qVBVdrSf-WuKw5ZpvcBw/vr-hmds-in-the-editor-running-under-sys-spec-water-7-8-have-rendering-issues-with-water)
- **Event- and rate-driven updates**:
  - Unreal: Capture Every Frame, Capture on Movement.
  - HDRP: Every Frame, On Enable, On Demand.
  - Unity cube probes: On Awake, Every Frame (time-sliced over 9 or 14 frames), Via Scripting.
  - Babylon: `refreshRate` 0, 1, 2…N.
  - Unity Custom Render Texture: "Period": "the amount of time in seconds over which Unity updates a real-time texture. A value of 0.0 updates every frame."
  
  — [Unreal](https://dev.epicgames.com/documentation/en-us/unreal-engine/planar-reflections-in-unreal-engine); [HDRP planar](https://docs.unity3d.com/Packages/com.unity.render-pipelines.high-definition@17.0/manual/Planar-Reflection-Probe.html); [Unity Reflection Probe](https://docs.unity.com/en-us/engine/current/manual/lighting-overview/reflections/class-reflection-probe); [Babylon d.ts](https://app.unpkg.com/@babylonjs/core@8.12.1/files/Materials/Textures/renderTargetTexture.d.ts); [Unity Custom Render Texture](https://docs.unity.com/en-us/engine/current/manual/materials-and-shaders/textures/textures-reference/class-custom-render-texture)
- **Caps and atlases (HDRP)**:
  - "Max Planar Reflection On Screen", "Max Cube Reflection On Screen"
  - a "Reflection 2D Atlas Size" shared by cube and planar probes ("determines how many probes can render at once and their resolution")
  - "Decrease Reflection Probe Resolution To Fit", which lowers resolution when the atlas is full
  - planar and cube resolution tiers L/M/H
  
  — [HDRP Asset](https://docs.unity3d.com/Packages/com.unity.render-pipelines.high-definition@17.0/manual/HDRP-Asset.html)
- Planar atlas sizes offered in HDRP 8.3 were 2048–16384. A user hit "No more space in the planar reflection probe atlas" with several mirrors (anecdotal). Setting a planar probe to 16384 froze the editor because "the RTHandle system scales all the auto sized allocated render texture to the max viewport of the camera". That is a memory trap of screen-relative pooling. — [HDRP PlanarReflectionAtlasResolution 8.3](https://docs.unity3d.com/Packages/com.unity.render-pipelines.high-definition@8.3/api/UnityEngine.Rendering.HighDefinition.PlanarReflectionAtlasResolution.html); [Unity discussion](https://discussions.unity.com/t/how-do-i-increase-the-planar-reflection-probe-atlas-size/256052); [Unity issue tracker](https://issuetracker.unity3d.com/issues/hdrp-editor-freezes-on-changing-planer-reflection-resolution-to-16384)
- Unreal: screen percentage saves GPU pixel cost, but cost "depends on scene triangles and draw calls, which do not scale with Screen Percentage". Extra FOV increases render-thread and GPU cost. Prefilter roughness costs more as it grows. — [Unreal: Planar Reflections](https://dev.epicgames.com/documentation/en-us/unreal-engine/planar-reflections-in-unreal-engine)
- **Render-once caching**: Babylon `REFRESHRATE_RENDER_ONCE`; HDRP On Enable / On Demand; "Baked Reflection Probes use the Frame Settings at baking time only." — [Babylon d.ts](https://app.unpkg.com/@babylonjs/core@8.12.1/files/Materials/Textures/renderTargetTexture.d.ts); [HDRP Frame Settings](https://docs.unity3d.com/Packages/com.unity.render-pipelines.high-definition@17.0/manual/Frame-Settings.html)
- **Transient aliasing**: Frostbite's FrameGraph (GDC 2017) automated ESRAM aliasing and "saved tons of GPU memory". Frame-graph resources live within a single frame, which enables reuse, with a warning that misuse can increase memory. — [O'Donnell, FrameGraph slides](https://www.slideshare.net/DICEStudio/framegraph-extensible-rendering-architecture-in-frostbite); [Filament FrameGraph notes](https://google.github.io/filament/notes/framegraph.html)
- Rendering only the newly exposed region of a world-anchored texture (toroidal update) keeps update cost proportional to motion. The GPU Gems 2 clipmap chapter's worst-case full update of a 255² level is about 1.0 ms upsampling plus 0.6 ms normal-map computation on GPU (2005 hardware). Smooth motion touches "only a small L-shaped region". — [GPU Gems 2, ch. 2](https://developer.nvidia.com/gpugems/gpugems2/part-i-geometric-complexity/chapter-2-terrain-rendering-using-gpu-based-geometry)

### Inferences
Proposed Cleo policy stack, all derived from the above:
1. **Eligibility.** Each frame, for each capture, check: is the consumer surface in the main frustum (and not occluded, using last-frame main-view Hi-Z of the *consumer surface*, which is valid because it is a main-view test); is it front-facing; and is its projected screen size above a threshold (for example 2–5% of screen height).
2. **Priority.** Score = screen size × importance ÷ (frames since last update). Pick the top K within a per-frame GPU-time budget, measured with timestamp queries where available and estimated otherwise.
3. **Rate classes.** Every frame (camera-dependent mirrors and portals); every Nth frame staggered (monitors); on change (UI previews, minimap texel-step); once (static vistas).
4. **Resolution.** Scale with projected size, snapped to power-of-two tiers so pooled targets are reused.
5. **Memory.** Fixed atlases or pools per format and tier, with a max-on-screen count and graceful downgrade (HDRP's "decrease resolution to fit").
6. **Invalidation.** Capture transform moved, observed-region dynamic objects moved, time-of-day or lighting changed, or the consumer became visible after being hidden longer than its staleness limit.
7. **Mips.** Generate only when a consumer samples a blurred level (rough mirrors, distant screens). Downsample with a compute or blit chain, never every frame for on-demand captures.

### Gaps
- No public numeric screen-size thresholds or per-frame capture ms budgets from shipped games were found. Only Batman's "2 surfaces/frame" and Unreal's "half your frame" heuristic.
- The CryEngine water update factor semantics and default are unverified, and the sources conflict.
- No FrameGraph MB savings figure was obtained (slides only say "tons").

## 7. Painting and simulation render targets: ping-pong, draw-material-to-RT, accumulation, world-to-texture mapping around the player (scrolling or toroidal), precision and formats

### Takeaway
Paint and sim targets are double-buffered (ping-pong) because a pass cannot read and write the same texture. That is a hard rule in WebGPU usage scopes, and engines expose it as "Double Buffered" (Unity) or two alternating RTs (Unreal tutorials). Contact capture is typically an orthographic, thin-frustum render from below or above (Batman snow: "ankle-high" ortho frustum, white-on-black, 4-tap Poisson filter, accumulate, slowly refill). Player-centred trails use a world-anchored window that moves in whole-texel steps: either scroll the content by the UV offset during the ping-pong copy, or address it toroidally so only the newly exposed L-shaped strip is cleared. Use R16F or RG16F for heights and velocities (filterable and renderable everywhere). R32F needs optional features for filtering or blending in WebGPU, and half-float's 11-bit significand stalls slow accumulation.

### Cited Findings
- **Batman: Arkham Origins deformable snow** (GDC 2014):
  - Capture: "Clear to black", "Render actors in white" from under the surface with an "ankle-high" orthographic frustum, "Filter and accumulate (ping/pong) in a texture". Stage 1 is a "4-tap bilinear Poisson" filter, stage 2 adds to the heightmap.
  - Resolution: "Min(512, ¼ * (SurfaceX, SurfaceY))", and it "Doesn't need to be high-res, looks better in lower resolutions".
  - Refill: subtract "a small value" each update to replenish snow.
  - Cost: "< 1.0ms GPU on PS3/360", "2 MB" (consoles), "2-4 MB (FP16 vs FP32 on PC)".
  - Mapping: surface UVs "align with ortho frustum" in 0–1, and affecting objects are found via a quad-tree lookup.
  
  — [Barré-Brisebois slides](https://www.slideshare.net/colinbb/gdc2014-deformable-snow-rendering-in-batman-arkham-origins)
- **Rise of the Tomb Raider deferred snow deformation** (GPU Pro 7, Michels and Sikachev): it moves cost from rendering a deformation heightmap to reconstructing depression and elevation during the snow render pass, avoiding statically tessellated high-poly snow. (Summary-level only; the sliding-window details were not verified.) — [Graphics & Game Gems DB entry](https://www.gameenginegems.com/gemsdb/article.php?id=1314); [GPU Pro 7 (O'Reilly)](https://oreilly.com/library/view/gpu-pro-7/9781498742542); [SIGGRAPH 2015 RoTR talk](https://history.siggraph.org/learning/labs-rd-rendering-techniques-in-rise-of-the-tomb-raider)
- **UE snow trails around the player** (Kodeco, Tommy Tran):
  - A downward orthographic scene capture with a post-process mask writes a grayscale trail mask.
  - The capture follows the player but must move in discrete pixel-sized steps. Sub-pixel moves blur the persistent target.
  - The persistent buffer is shifted by the move offset converted to UV space inside the draw material, and two render targets alternate ("each render target writes to the other").
  - The capture size is stored in a Material Parameter Collection for the ground material's projection.
  
  — [Kodeco: Creating Snow Trails in UE4](https://www.kodeco.com/5760-creating-snow-trails-in-unreal-engine-4)
- **Toroidal addressing** (GPU Gems 2 geometry clipmaps): "To avoid having to translate the existing data, we perform all accesses toroidally" with wraparound addressing. Viewer motion leaves "only a small L-shaped region" to update, written with 2–4 quads when it wraps across the boundary. — [GPU Gems 2, ch. 2](https://developer.nvidia.com/gpugems/gpugems2/part-i-geometric-complexity/chapter-2-terrain-rendering-using-gpu-based-geometry)
- **Unity Custom Render Texture**:
  - Double Buffered: "Each update swaps the two buffers. This allows you to read the result of the preceding update in the shader."
  - Update Zones: centre, size, rotation, pass, normalised or pixel space.
  - "Wrap Update Zones" lets partial update zones "wrap around the border of the texture", which supports toroidal painting.
  - Per-face cubemap update toggles.
  - Period-based realtime updates.
  
  — [Unity Custom Render Texture](https://docs.unity.com/en-us/engine/current/manual/materials-and-shaders/textures/textures-reference/class-custom-render-texture)
- **WebGPU read/write hazard**: "One render pass is one usage scope." The compatible usage combinations are limited to input, constant, storage-read and attachment-read usages. So a texture subresource cannot be both a writable colour attachment and a sampled binding in the same pass. That is my reading of the usage-scope rules, which the extracted text did not spell out as a sentence. — [W3C WebGPU spec](https://www.w3.org/TR/webgpu/)
- **WebGPU formats**: `float32-filterable` "allows filtering of r32float, rg32float, or rgba32float", `float32-blendable` allows blending of the same formats, and `rg11b10ufloat-renderable` makes `rg11b10ufloat` renderable, blendable and multisampleable. All are optional features. `texture-formats-tier1` implies rg11b10ufloat-renderable. — [MDN GPUSupportedFeatures](https://developer.mozilla.org/en-US/docs/Web/API/GPUSupportedFeatures)
- **WebGL2 formats**: `EXT_color_buffer_float` (WebGL2 only; "Baseline: Widely available" since September 2021) makes R16F, RG16F, RGBA16F, R32F, RG32F, RGBA32F and R11F_G11F_B10F colour-renderable. Linear filtering of 32F and float blending are separate extensions (`OES_texture_float_linear`, `EXT_float_blend`). — [MDN EXT_color_buffer_float](https://developer.mozilla.org/en-US/docs/Web/API/EXT_color_buffer_float)
- **Half-float precision**: 11-bit significand (10 stored), about 3.3 decimal digits, max 65504. Spacing is 2⁻¹¹ in [0.5, 1), 1 in [1024, 2048), 2 in [2048, 4096). — [Wikipedia: Half-precision floating-point](https://en.wikipedia.org/wiki/Half-precision_floating-point_format)
- BoatAttack stores its planar reflection in `RGB111110Float` (no alpha, no sign), a compact HDR colour format. — [BoatAttack](https://github.com/Unity-Technologies/BoatAttack/blob/master/Packages/com.verasl.water-system/Scripts/Rendering/PlanarReflections.cs)

### Inferences
- **Format guidance for Cleo** (from the precision and capability facts above):
  - Snow or footprint depth in 0–1: R16F or R8/R16 unorm. R16F has a step of about 2⁻¹¹ near 1.0, so per-frame refill deltas below about 5e-4 are lost near the top of the range. Store "depression" (0 = untouched) so values stay near 0, where half-float is dense, or use R16 unorm if available.
  - Ripple and heightfield wave sims: RG16F holding (height, previous height) or (height, velocity) per texel. Height in ±1 works in half-float with a damping factor, which also hides drift.
  - Decal accumulation: RGBA8 or RGBA16F with alpha blending (blendable everywhere).
  - R32F only when needed. It is unfilterable and unblendable in WebGPU without optional features, so sample it with `textureLoad` and manual bilinear, or fall back to RG16F.
- **Player-centred trails**: prefer toroidal addressing over scroll-copy. Keep the world origin snapped to texels, sample with `fract(worldXZ / size)` and repeat wrap, and each frame clear only the strip(s) newly entering the window. That needs no full-texture copy, but the ping-pong sim still runs on the whole texture if it is a wave sim. Scroll-copy is simpler and fuses into the ping-pong pass for free, because the sim already reads the whole previous buffer. For wave sims, fold the scroll offset into the read UV of the sim pass.
- **Contact rendering options**:
  - Orthographic depth capture of characters from below with a thin frustum (Batman). Costs a draw per affecting object.
  - Analytic stamps: draw small quads or SDF splats at foot and wheel contact points supplied by gameplay or physics. Cheapest, and needs no scene capture.
  
  For Cleo, analytic stamps fed by the existing Footsteps and physics contact events fit well; ortho capture is the fallback for arbitrary shapes.
- Update paint and sim targets at a fixed simulation rate (for example 30–60 Hz, decoupled from frame rate) so wave speed is stable, sub-stepping or skipping as needed.

### Gaps
- RoTR's exact sliding-window or toroidal scheme, resolution and cost were not verified (the chapter text was not accessible).
- No measured costs were found for heightfield ripple sims at given resolutions on modern GPUs.
- Exact WebGPU core-format filterability and blendability tables (r16float, rg16float and others) were not extracted from the spec. My understanding is that core WebGPU makes 16-bit float formats filterable, renderable and blendable, but that was not verified in this session.

## 8. Colour pipeline for captured images: linear HDR vs display-referred LDR, exposure, emissive screen intensity, sRGB, banding

### Takeaway
Engines distinguish two consumers. Reflections and portals feed back into lighting, so they store linear HDR scene colour without post and are exposed and tonemapped by the main view: HDRP skips post in probes, three.js stores half-float and tonemaps when the reflector surface is shaded, and BoatAttack uses R11G11B10F. "Camera feeds" (monitors, UI previews) want a finished picture: Unreal's Final Color LDR, HDR or tone-curve capture sources. For in-world screens, store a display-referred image tonemapped with the capture's own exposure. Then emit it as an emissive at a physical screen luminance (roughly 100–500 nits for SDR displays), scaled by the main view's exposure, so a bright scene on a screen in a dark room does not blow out and a dark scene stays dark.

### Cited Findings
- Unreal capture sources include:
  - SCS_SceneColorHDR ("SceneColor (HDR) in RGB, Inv Opacity in A"), SCS_SceneColorHDRNoAlpha
  - SCS_FinalColorLDR
  - SCS_FinalColorHDR ("in linear working color space")
  - SCS_FinalToneCurveHDR ("with tone curve in linear sRGB gamut")
  - depth, device depth, normal and base colour
  
  A user found no single source giving LDR colour plus opacity and used two captures (anecdotal). — [UE API: ESceneCaptureSource](https://dev.epicgames.com/documentation/unreal-engine/API/Runtime/Engine/ESceneCaptureSource); [UE 5.3 enum gist](https://gist.github.com/bluebright/e603fddcea0461b81763e0d52dd8660d); [UE forum](https://forums.unrealengine.com/t/is-there-a-way-to-get-ldr-scene-color-and-alpha-in-a-single-scenecapture-pass/2601466)
- HDRP probes:
  - No post-processing in probe captures, to avoid double application (unverified excerpt).
  - "Multiplier" scales the captured texture.
  - "Range Compression Factor" divides the probe result "to deal with very bright or dark objects in the reflections that would otherwise be saturated".
  - Capture "Color format" follows the HDRP colour buffer format.
  - Probe captures in HDRP are expected to hold very high values because lights use physical units (forum, anecdotal).
  
  — [HDRP Reflection Probes Intro](https://docs.unity3d.com/Packages/com.unity.render-pipelines.high-definition@17.0/manual/Reflection-Probes-Intro.html); [HDRP Reflection Probe](https://docs.unity3d.com/Packages/com.unity.render-pipelines.high-definition@17.0/manual/Reflection-Probe.html); [HDRP Planar Reflection Probe](https://docs.unity3d.com/Packages/com.unity.render-pipelines.high-definition@17.0/manual/Planar-Reflection-Probe.html); [Unity discussion: probe burn-out](https://discussions.unity.com/t/reflection-probe-in-hdrp-burn-out/896414)
- three.js `Reflector`'s render target has no explicit colour space (half-float). The reflector's output shader includes `tonemapping_fragment` and `colorspace_fragment`, so tone mapping and sRGB conversion happen when the reflection is composited on the main screen. — [Reflector.js](https://github.com/mrdoob/three.js/blob/dev/examples/jsm/objects/Reflector.js)
- Real display luminances: RTINGS treats more than 500 cd/m² as a good SDR peak. One retailer guide lists older LCD TVs at 200–400 nits and OLED TVs at 600–800 nits. HDR highlights can exceed 1,000 nits. These are consumer measurements, not engine guidance. — [RTINGS peak brightness](https://www.rtings.com/tv/tests/picture-quality/peak-brightness); [Best Buy Canada guide](https://blog.bestbuy.ca/tv-audio/will-your-new-tv-monitor-or-projector-be-bright-enough)

### Inferences
- **Cleo rule set**:
  - **Reflections, portals, cube captures** sampled as lighting: store linear, pre-exposed with the *main* view's current pre-exposure. That keeps fp16 or R11G11B10 in range and matches Cleo's pre-exposure convention. The consuming material undoes or compensates the exposure if the capture was rendered with an older exposure value: store the exposure used alongside the texture and multiply by `currentExposure / captureExposure` on read. Formats: RGBA16F, or RG11B10 when no alpha is needed (WebGPU optional renderable feature; WebGL2 via `EXT_color_buffer_float`).
  - **Monitors and camera feeds**: render with the capture's own fixed or slowly adapted exposure and tonemap to display-referred [0,1]. Store in `rgba8unorm-srgb`, which gives sRGB encode on write and decode on sample in hardware and avoids banding in dark tones that linear 8-bit storage causes. On the screen material, output `emissive = decode(texel) × screenNits`, where `screenNits` is about 100–300 for a typical monitor and configurable per screen. That luminance then passes through the main view's exposure and tonemapper like any emissive. A dark room with a bright monitor then looks right, and the feed does not double-tonemap the scene's own highlights in a way the main view cannot recover.
  - **UI model previews** composited in 2D UI: render to display-referred sRGB with premultiplied alpha, using the UI's own fixed exposure. They bypass the 3D scene's exposure entirely.
- **Banding**: 8-bit sRGB storage plus dither in the capture's tonemap pass suffices for screens. Banding is worse if a camera feed is stored as 8-bit *linear*. Avoid that.
- Bloom from in-world screens comes naturally from the emissive luminance in the main view. The capture itself should skip bloom.

### Gaps
- No engine documentation or talk was found that prescribes emissive nits for in-world screens, or describes how shipped games expose camera-feed captures relative to the main view. The guidance above is inference.
- Whether HDRP planar probes render pre-exposed with the main camera's exposure was not verified.

## 9. Feedback and recursion hazards: a capture seeing its own surface, mirror-in-mirror, and how engines break it

### Takeaway
There are three standard defences:
1. Exclude the consuming surface from its own capture: hide it, use a layer or culling mask, or Hidden Actors.
2. Sample the *previous* frame's texture for any surface visible inside another capture: double-buffer the capture, which WebGPU's usage-scope rules make mandatory anyway.
3. Cap recursion with a global re-entrancy flag or depth counter, and fake the deepest level (Valve: 2 real levels then copies; Lague: limit 5 with the screen masked at the deepest level).

Without a guard, multiple mirrors recurse unboundedly. Unity has an editor stack-overflow bug report from exactly this.

### Cited Findings
- **Self-exclusion**:
  - three.js Reflector sets `scope.visible = false` during its own render, and `ReflectorNode` hides its material.
  - Lague sets the portal screen to shadows-only and masks the linked screen during the render.
  - HDRP planar probes have a Culling Mask.
  - Unreal advises adding the water plane to Hidden Actors when rendering two-sided.
  
  — [Reflector.js](https://github.com/mrdoob/three.js/blob/dev/examples/jsm/objects/Reflector.js); [ReflectorNode.js](https://github.com/mrdoob/three.js/blob/dev/src/nodes/utils/ReflectorNode.js); [Portal.cs](https://github.com/SebLague/Portals/blob/master/Assets/Scripts/Core/Portal.cs); [HDRP planar probe](https://docs.unity3d.com/Packages/com.unity.render-pipelines.high-definition@17.0/manual/Planar-Reflection-Probe.html); [Unreal planar](https://dev.epicgames.com/documentation/en-us/unreal-engine/planar-reflections-in-unreal-engine)
- **Cross-reflector recursion**:
  - three.js WebGL Reflector has no cross-reflector guard, so reflectors that see each other trigger nested passes.
  - `ReflectorNode` adds `bounces` (default true): with `bounces === false`, a module-level `_inReflector` flag makes nested reflectors return early. `bounces` also selects per-RENDER vs per-FRAME update timing.
  
  — [Reflector.js](https://github.com/mrdoob/three.js/blob/dev/examples/jsm/objects/Reflector.js); [ReflectorNode.js](https://github.com/mrdoob/three.js/blob/dev/src/nodes/utils/ReflectorNode.js)
- Unity issue: multiple mirror objects with a custom reflective script crashed the editor. `OnWillRenderObject` created reflection cameras that rendered other mirrors, which created more cameras, until stack overflow. Status "Won't Fix" (user script issue). — [Unity Issue Tracker](https://issuetracker.unity3d.com/issues/editor-crashes-with-camera-setuprender-or-camera-customrender-when-using-multiple-objects-with-custom-reflective-shader)
- **Previous-frame texture**: the Khronos Vulkan tutorial avoids feedback by refreshing the reflection binding "to point to the reflection image from the previous frame". It requires the attachment-to-sampled layout transitions outside the pass. — [Vulkan tutorial](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Advanced_Topics/Planar_Reflections.html)
- **Recursion caps**: Portal renders two real layers, and deeper ones are copies of the second. The `r_portal_stencil_depth` cap is reported to help performance and the "five-portal problem" (anecdotal). Lague uses `recursionLimit = 5`, renders deepest first, and masks the linked screen at the deepest level. — [CS50 notes](https://cs50.harvard.edu/games/2018/notes/11); [thinking.withportals](https://thinking.withportals.com/forum/topic/question-about-portal-depth-with-noclip-t10073); [Portal.cs](https://github.com/SebLague/Portals/blob/master/Assets/Scripts/Core/Portal.cs)
- WebGPU validation: a render pass is one usage scope, and a writable attachment cannot coexist with a sampled use of the same subresource (inferred from the spec's compatible-usage list). So same-frame self-sampling is a validation error, not just a visual bug. — [W3C WebGPU](https://www.w3.org/TR/webgpu/)

### Inferences
- Cleo should build a capture dependency graph each frame. Nodes are captures; edges point to captures whose consumer surfaces are visible in another capture's frustum. Render in topological order. For cycles (mirror facing mirror, monitor showing its own camera's room), break the edge by having the inner surface sample the previous frame's texture (double-buffered capture) or a fallback (probe or solid colour). Enforce a global depth cap (1–2 for mirrors and portals). This generalises Valve's and Lague's approaches and satisfies WebGPU's usage-scope rule.
- A monitor that sees itself ("video feedback") is a legitimate artistic effect when it uses the previous frame. Allow it, but bound it by the cap.

### Gaps
- No engine documentation was found describing a general capture-dependency scheduler. Existing engines rely on per-feature hacks (hide self, layers, flags).

## 10. Multiple views at scale: batching several views, atlases, multi-view/instanced approaches, and WebGPU-era engines

### Takeaway
At scale, engines use four tools:
- **Atlases** for many small captures (HDRP's shared Reflection 2D atlas for planar and cube probes, with max-on-screen caps; shadow-cascade atlases as precedent).
- **Shared scene work** across views: Unreal's `bRenderInMainRenderer` renders a capture as extra passes of the main renderer instead of a separate renderer, but in 5.4.4 it applied only to depth captures and has had bugs.
- **Hardware multiview / instanced stereo**: VR-oriented, and absent from WebGPU (no multiview proposal found).
- **Per-camera reflector instances** (three.js), and the render-bundle caveat that bundled pass topology forces render targets to render every frame (Babylon snapshot rendering).

For Cleo the practical path is an atlas of small captures rendered with per-viewport `setViewport`, sharing culling results and uniform uploads, plus strict budgets.

### Cited Findings
- HDRP: "Reflection 2D Atlas Size" sets the atlas for cube and planar probes and "determines how many probes can render at once and their resolution". Related settings are "Max Planar Reflection On Screen" and "Decrease Reflection Probe Resolution To Fit". — [HDRP Asset](https://docs.unity3d.com/Packages/com.unity.render-pipelines.high-definition@17.0/manual/HDRP-Asset.html)
- Microsoft's CSM sample renders all cascades into one large buffer, each with its own viewport. That is the standard single-target, many-viewports pattern. — [Microsoft: CSM](https://learn.microsoft.com/en-us/windows/win32/dxtecharts/cascaded-shadow-maps)
- GTA V renders its 4 cascades into one 1024×4096 texture. — [Courrèges, GTA V](https://www.adriancourreges.com/blog/2015/11/02/gta-v-graphics-study/)
- Unreal `bRenderInMainRenderer` renders "the scene capture as additional render passes of the main renderer rather than as an independent renderer". `r.SceneCapture.AllowRenderInMainRenderer` (default on) gates it, and in the 5.4.4 cvar index it "applies only to SceneDepth & DeviceDepth scene capture as an optimization". Users reported world-position reconstruction and skeletal-mesh LOD flicker problems with it, which Epic says are fixed for 5.8 (anecdotal and forum). — [UE API: USceneCaptureComponent2D](https://dev.epicgames.com/documentation/en-us/unreal-engine/API/Runtime/Engine/USceneCaptureComponent2D); [UE 5.4.4 cvar index](https://indxzero.github.io/ue544cvarwiki/articles/r.scenecapture.allowrenderinmainrenderer); [UE forum: depth capture issue](https://forums.unrealengine.com/t/use-scenecapturecomponent2d-to-capture-scene-depth-with-render-in-mian-renderer-on-will-cause-some-problem/2589991); [UE forum: LOD flicker](https://forums.unrealengine.com/t/scenecapture-that-running-on-mainrenderer-make-skeletalmesh-lod-flickering/2690491/3)
- three.js `ReflectorNode` keeps one virtual camera per main camera (`WeakMap`) and one render target per virtual camera (`Map`). An internal `ReflectorBaseNode` lets several texture views share one render. Updates run per render (`NodeUpdateType.RENDER`) when `bounces` is true, otherwise once per frame. — [ReflectorNode.js](https://github.com/mrdoob/three.js/blob/dev/src/nodes/utils/ReflectorNode.js)
- Babylon: `refreshRate` throttles render targets, but FAST snapshot rendering (render bundles) forces RTTs to render every frame to keep pass and bundle topology consistent (maintainer comment). — [Babylon forum](https://forum.babylonjs.com/t/is-it-intentional-that-the-shadow-map-refresh-rate-is-ignored-under-fast-snapshot-rendering/63523)
- WebGPU multiview: no dedicated gpuweb multiview proposal turned up in 2025 working-group activity. A wgpu issue asks for multiview-like multi-layer rendering for OpenXR. (Absence of evidence from searches, not proof.) — [W3C GPU WG activity 2025](https://www.w3.org/groups/wg/gpu/activity/2025/); [wgpu issue #8565](https://github.com/gfx-rs/wgpu/issues/8565)

### Inferences
- **Cleo design**: a "capture atlas" per format class, for example an RGBA16F linear-HDR atlas for reflections and portals and an `rgba8unorm-srgb` atlas for screens and previews. Each capture is allocated a power-of-two tile. All due captures render in one or a few render passes with `setViewport`/`setScissorRect` per capture, which WebGPU allows within a pass. Per-view uniforms go into one dynamic-offset buffer and per-view culling runs on the CPU (or a compute pass). That amortises pass begin/end, pipeline binding and uniform uploads. Bilinear sampling needs a guard band (gutter) or a clamp to the tile's inset rect. Mips in an atlas need per-tile padding (HDRP's "last valid mip" settings exist for this reason).
- Do not count on hardware multiview in WebGPU. Instanced-viewport tricks (SV_ViewportArrayIndex) are not available in WGSL. Batching across views is therefore CPU and pass-level batching, not GPU multi-view.
- If Cleo uses render bundles for the main view, capture passes should have their own bundles keyed by view, so throttled captures do not force re-recording or every-frame rendering (the Babylon trap).
- Cube captures map naturally to a 6-layer texture with one pass per face. Time-slice them (one or two faces per frame) and convert or filter them only after all faces are fresh.

### Gaps
- PlayCanvas's handling of multiple render-target cameras was not researched in this session (API-level coverage belongs to the other researcher).
- No published measurements were found of atlas-batched versus separate-pass capture rendering cost, on WebGPU or native.
- Whether Unreal 5.5–5.8 extended `bRenderInMainRenderer` to colour captures was not confirmed.
