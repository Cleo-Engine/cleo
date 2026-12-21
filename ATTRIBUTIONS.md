# Attributions

Cleo is built on other people's work: libraries, code adapted from other projects, fonts and icons, assets, and the
published research its techniques come from. This file credits all of it, product by product, and carries the licence
texts that adapted code asks to travel with it. Cleo's own code is released under the MIT License ([LICENSE](LICENSE));
everything this file lists keeps the terms it names.

- **Packages** keep their own licence files in `node_modules`; this file names each one, its licence and its copyright
  holder. Versions are the ones installed when this file was written.
- **Vendored and adapted code** (code copied into this repository or ported from another project) is listed with where
  it lives here, and its licence text is reproduced in [Licence texts](#licence-texts).
- **Techniques** are credited to the papers, talks and articles they come from, cited as (Author, Year) and listed in
  APA 7 style under [References](#references).
- Everything listed here can be used freely under the terms named. Items whose use may run into patents, or whose
  terms could not be confirmed, are not listed; they are tracked separately.

Contents:

1. [Engine runtime](#1-engine-runtime): ships inside every published application, Studio and the desktop app.
2. [Studio and Creator](#2-studio-and-creator): the editors, in the browser and in the desktop app.
3. [Desktop app, Companion, host and MCP server](#3-desktop-app-companion-host-and-mcp-server)
4. [Every package, by licence](#4-every-package-by-licence)
5. [Build, test and CI tools](#5-build-test-and-ci-tools): used to build and test; not shipped.
6. [Example projects and prefabs](#6-example-projects-and-prefabs)
7. [Services](#7-services)
8. [Techniques and research](#8-techniques-and-research)
9. [References](#references)
10. [Licence texts](#licence-texts)

---

## 1. Engine runtime

The engine (`src/`) ships inside every published application, Studio, Creator and the desktop app.

### Packages

| Package | Version | Licence | Copyright | Used for |
|---|---|---|---|---|
| [@dimforge/rapier3d-compat](https://github.com/dimforge/rapier) | 0.21.0 | Apache-2.0 | © 2020 Dimforge EURL | The Rapier physics backend (WebAssembly) |
| [cannon-es](https://github.com/pmndrs/cannon-es) | 0.20.0 | MIT | © 2015 cannon.js Authors | The Cannon physics backend |
| [gl-matrix](https://glmatrix.net) | 3.4.4 | MIT | © 2015-2025 Brandon Jones, Colin MacKenzie IV | Vector, matrix and quaternion math |
| [howler](https://howlerjs.com) | 2.2.4 | MIT | © 2013-2020 James Simpson and GoldFire Studios, Inc. | Audio playback |
| [jolt-physics](https://github.com/jrouwe/JoltPhysics.js) | 1.1.1 | MIT | © 2022-2024 Jorrit Rouwe | The Jolt physics backend (WebAssembly build of Jolt Physics) |
| [meshoptimizer](https://github.com/zeux/meshoptimizer) | 1.3.0 | MIT | © 2016-2026 Arseny Kapoulkine | Decoding meshopt-compressed glTF (`EXT_meshopt_compression`); compressing a published application's meshes (index-sequence and vertex codecs) and decoding them in the player |
| [sucrase](https://github.com/alangpierce/sucrase) | 3.35.1 | MIT | © 2012-2018 various contributors | Compiling game scripts from TypeScript |
| [uuid](https://github.com/uuidjs/uuid) | 14.0.2 | MIT | © 2010-2020 Robert Kieffer and other contributors | Node and asset ids |
| [yuka](https://mugen87.github.io/yuka/) | 0.7.8 | MIT | © 2022 Yuka authors | AI: navigation meshes, fuzzy logic, goals, perception |

Their own dependencies are listed in [section 4](#4-every-package-by-licence).

### Vendored code

| What | Where | Licence | Copyright | Notes |
|---|---|---|---|---|
| [naga](https://github.com/gfx-rs/wgpu) 29.0.4, the shader translator of the wgpu project | `src/graphics/rhi/webgpu/naga/` (WebAssembly) | MIT OR Apache-2.0 | © 2025 The gfx-rs developers | Translates GLSL to WGSL for WebGPU. Built from `tools/naga-wasm` with [wasm-bindgen](https://github.com/rustwasm/wasm-bindgen) 0.2.127 (MIT OR Apache-2.0, © 2014 Alex Crichton). The Rust crates compiled in are listed below. |
| [Basis Universal](https://github.com/BinomialLLC/basis_universal) 2.50, its WebAssembly transcoder | `src/graphics/ktx2/basis/` (WebAssembly) | Apache-2.0 | © 2016-2026 Binomial LLC | Transcodes KTX2 textures (ETC1S, UASTC) into the GPU's block format, in workers. Copied unmodified from the v2_50 tag; its LICENSE and NOTICE ship beside it, and its README gives the files' SHA-256. "Basis Universal" is a trademark of Binomial LLC. |
| [assimpjs](https://github.com/kovacsv/assimpjs), the WebAssembly build of the [Open Asset Import Library](https://github.com/assimp/assimp) | `src/graphics/utils/assimpjs.js` | MIT (assimpjs); BSD-3-Clause (assimp) | © 2021 Viktor Kovacs; © 2006-2026 assimp team | Imports FBX, OBJ and the other formats assimp reads. assimp includes Poly2Tri (BSD-3-Clause, © 2009-2010 Poly2Tri Contributors). |

The Rust crates in the naga build, all MIT OR Apache-2.0 unless named: `arrayvec`, `autocfg`, `bit-set`, `bit-vec`,
`bitflags`, `bumpalo`, `cfg-if`, `equivalent`, `half`, `hashbrown`, `indexmap`, `log`, `num-traits`, `once_cell`,
`proc-macro2`, `quote`, `rustc-hash`, `rustversion`, `syn`, `thiserror`, `unicode-width`, `unicode-xid`,
`wasm-bindgen-*`; `cfg_aliases`, `crunchy` and `libm` (MIT); `codespan-reporting` (Apache-2.0); `foldhash` (Zlib);
`hexf-parse` (CC0-1.0); `pp-rs` (BSD-3-Clause); `unicode-ident` ((MIT OR Apache-2.0) AND Unicode-3.0); `zerocopy`
(BSD-2-Clause OR Apache-2.0 OR MIT).

### Adapted code

Code ported from another project, as opposed to a technique taken from a paper (those are in
[section 8](#8-techniques-and-research)). Licence texts are under [Licence texts](#licence-texts).

| What | Where | From | Licence |
|---|---|---|---|
| Linearly transformed cosine (LTC) tables for area lights, and the edge integral | `src/graphics/ltcTables.ts` (generated by `tools/ltc/importTables.mjs`), `chunks/areaLights.wgsl` | [three.js](https://github.com/mrdoob/three.js) r160, `RectAreaLightUniformsLib.js`, which carries the fit of Heitz et al. (2016) | MIT, © 2010-2023 three.js authors |
| Sharp-crested ocean waves (each wave exp(sin x − 1), the next one read where the last drags the point) | `src/physics/water/waves.ts`, `src/graphics/shaders/wgsl/water.wgsl` | afl_ext, "Very fast procedural ocean" (afl_ext, 2017) | MIT, © 2017-2024 afl_ext |
| "Hash without sine" | `src/core/math.ts` (`hash12`), and the WGSL hashes in `chunks/terrainStack.wgsl`, `water.wgsl`, `waterWaveStep.wgsl` and others | Hoskins (2014) | MIT, © 2014 David Hoskins |
| Robust contrast-adaptive sharpening (RCAS), reimplemented in WGSL | `src/graphics/shaders/wgsl/taaSharpen.wgsl` | AMD FidelityFX Super Resolution 1.0 (Advanced Micro Devices, 2021) | MIT, © 2021 Advanced Micro Devices, Inc. |
| AgX tone curve (Filament's polynomial fit of Troy Sobotka's AgX) and its Punchy look | `src/graphics/shaders/wgsl/chunks/grade.wgsl` | [Filament](https://github.com/google/filament) (Guy & Agopian, n.d.); AgX by Sobotka | Apache-2.0 (Filament) |
| Filament's light falloff (`getSquareFalloffAttenuation`), reflectance-to-F0 remap, roughness floor and specular antialiasing constants | `chunks/pbrLighting.wgsl`, `chunks/octNormal.wgsl`, `chunks/modelVarying.wgsl`, `src/graphics/material.ts` | Filament (Guy & Agopian, n.d.) | Apache-2.0 |
| Khronos PBR Neutral tone mapper | `chunks/grade.wgsl` | [KhronosGroup/ToneMapping](https://github.com/KhronosGroup/ToneMapping) (Khronos Group, 2024) | Apache-2.0 |
| ACES filmic tone curve fit | `chunks/tonemap.wgsl`, `shaders/screen/tonemap.glsl` | Narkowicz (2016) | Published on the author's blog for use |
| FXAA 3.11, quality variant, reimplemented in WGSL | `src/graphics/shaders/wgsl/fxaa.wgsl` | Lottes (2011) | Algorithm; no NVIDIA source code is included |

---

## 2. Studio and Creator

The editors, built with Vite and React. They include the engine of [section 1](#1-engine-runtime) and the shared
`applications/app-kit`.

### Packages

| Package | Version | Licence | Copyright | In | Used for |
|---|---|---|---|---|---|
| [@svar-ui/react-core](https://svar.dev), [@svar-ui/react-filemanager](https://svar.dev) | 2.6.0 | MIT | © 2025 XB Software Sp. z o.o. | app-kit, Studio | The asset explorer |
| [@xterm/xterm](https://github.com/xtermjs/xterm.js), [@xterm/addon-fit](https://github.com/xtermjs/xterm.js), [@xterm/addon-webgl](https://github.com/xtermjs/xterm.js) | 6.0.0, 0.11.0, 0.19.0 | MIT | © 2017-2019 The xterm.js authors | Studio | The Claude panel's terminal |
| [@xyflow/react](https://github.com/xyflow/xyflow) | 12.11.3 | MIT | © 2019-2025 webkid GmbH | Studio, Creator | Node graphs (animator, AI, asset graph, world graph, shader graph) |
| [@mediapipe/tasks-vision](https://github.com/google-ai-edge/mediapipe), with its face landmarker model (`applications/creator/public/models/face_landmarker.task`) | 0.10.35 | Apache-2.0 (the package and the model) | © The MediaPipe Authors; the model © Google LLC | Creator | Face capture: the face channels read off a reference clip (Motion Creator ▸ Video ▸ Face). Runs on the device; this version sends nothing anywhere |
| [class-variance-authority](https://github.com/joe-bell/cva) | 0.7.1 | Apache-2.0 | © 2022 Joe Bell | app-kit, Studio | Component styling variants |
| [clsx](https://github.com/lukeed/clsx) | 2.1.1 | MIT | © Luke Edwards | app-kit, Studio | Class names |
| [comlink](https://github.com/GoogleChromeLabs/comlink) | 4.4.2 | Apache-2.0 | © 2017 Google Inc. | Studio | Talking to xatlas' worker |
| [console-feed](https://github.com/samdenty/console-feed) | 3.8.0 | MIT | © Facebook, Inc. and its affiliates (per its licence file); by Sam Denty | app-kit, Studio | The logger panel |
| [dnd-core](https://github.com/react-dnd/react-dnd), [react-dnd-html5-backend](https://github.com/react-dnd/react-dnd) | 14.0.1, 14.1.0 | MIT | © 2015 Dan Abramov | Studio | Drag and drop |
| [dockview-react](https://github.com/mathuo/dockview) (with dockview-core) | 7.0.4 | MIT | © mathuo | app-kit, Studio, Creator | The docking layout |
| [javascript-obfuscator](https://github.com/javascript-obfuscator/javascript-obfuscator) | 4.2.2 | BSD-2-Clause | © Timofey Kachalov | Studio | Obfuscating scripts when publishing |
| [lip-sync-engine](https://github.com/biolimbo/lip-sync-engine), a WebAssembly build of [Rhubarb Lip Sync](https://github.com/DanielSWolf/rhubarb-lip-sync) with [PocketSphinx](https://github.com/cmusphinx/pocketsphinx) and its English models | 2.0.1 | MIT (the build and Rhubarb Lip Sync); BSD-style (PocketSphinx and its models) | © 2025 lip-sync-engine contributors; © Daniel S. Wolf (Rhubarb Lip Sync); © Carnegie Mellon University (PocketSphinx) | Studio | Lip sync: baking a dialogue line's mouth shapes from its voice |
| [jszip](https://github.com/Stuk/jszip) | 3.10.2 | MIT (chosen from MIT OR GPL-3.0-or-later) | © 2009-2016 Stuart Knightley, David Duponchel, Franz Buchinger, António Afonso | Studio | Project archives, and .ifczip files |
| [marked](https://github.com/markedjs/marked) | 18.2.0 | MIT, plus the Markdown licence | © 2018+ MarkedJS; © 2011-2018 Christopher Jeffrey; Markdown © 2004 John Gruber | app-kit | The docs viewer (Help ▸ Documentation) |
| [mediabunny](https://github.com/Vanilagy/mediabunny) | 1.65.2 | MPL-2.0 | © Vanilagy | Studio, Creator | Writing MP4 and WAV (Movie render) and reading video (Motion Creator) |
| [monaco-editor](https://github.com/microsoft/monaco-editor) | 0.52.2 | MIT | © 2016-present Microsoft Corporation | app-kit, Studio | The script editor |
| [react](https://react.dev), [react-dom](https://react.dev) | 18.3.1 | MIT | © Facebook, Inc. and its affiliates | app-kit, Studio, Creator | The UI |
| [react-arborist](https://github.com/jameskerr/react-arborist) | 3.16.0 | MIT | © James Kerr | Studio | The Scene tree |
| [tailwind-merge](https://github.com/dcastil/tailwind-merge) | 3.6.0 | MIT | © 2021 Dany Castillo | app-kit, Studio | Class names |
| [xatlasjs](https://github.com/repalash/xatlas.js), the WebAssembly build of [xatlas](https://github.com/jpcy/xatlas) | 0.2.0 | MIT | © 2018-2020 Jonathan Young (xatlas); by Palash Bansal (the build) | Studio | Lightmap uvs for baked occlusion maps |
| [web-ifc](https://github.com/ThatOpen/engine_web-ifc) | 0.0.81 | MPL-2.0 | © That Open Company and contributors | Studio | Reading IFC files (building and plant models) into Element Models, in the import worker |
| [IFClite](https://github.com/LTplus-AG/ifc-lite) (`@ifc-lite/geometry`, `@ifc-lite/parser`) | 10.1.0, 11.4.3 | MPL-2.0 (its WebAssembly also carries the third-party code its `THIRD_PARTY_NOTICES.txt` lists) | © Louis True and contributors | Studio | Reading IFC files web-ifc cannot read, in the import worker (never shipped with an application) |
| [laz-perf](https://github.com/hobuinc/laz-perf) | 0.0.7 | Apache-2.0 | © Hobu, Inc. and contributors | Studio | Reading LAZ files (compressed point clouds) into Point Cloud assets, in the import worker |
| [@cornerstonejs/codec-openjpeg](https://github.com/cornerstonejs/codecs), the WebAssembly build of [OpenJPEG](https://github.com/uclouvain/openjpeg) | 1.3.6 | MIT (the build); BSD-2-Clause (OpenJPEG) | © Chris Hafey and the Cornerstone contributors (the build); © 2002-2014 Université catholique de Louvain and the OpenJPEG authors | Studio | Decoding JPEG 2000 DICOM images into volume scans, in the import worker |
| [@cornerstonejs/codec-charls](https://github.com/cornerstonejs/codecs), the WebAssembly build of [CharLS](https://github.com/team-charls/charls) | 1.2.7 | MIT (the build); BSD-3-Clause (CharLS) | © 2020 Chris Hafey (the build); © 2007 Jan de Vaan and Victor Derks (CharLS) | Studio | Decoding JPEG-LS DICOM images into volume scans, in the import worker |

mediabunny, web-ifc and IFClite are used unmodified, as npm packages; their sources are available at the links above, as MPL-2.0 asks.

### Vendored code

| What | Where | Licence | Copyright | Notes |
|---|---|---|---|---|
| [Basis Universal](https://github.com/BinomialLLC/basis_universal) 2.50, its WebAssembly encoder | `applications/studio/src/features/publish/basis/` (WebAssembly) | Apache-2.0 | © 2016-2026 Binomial LLC | Encodes a published application's textures as KTX2 (ETC1S, UASTC), in the project worker. Never shipped: the player carries only the transcoder (section 1). Copied unmodified from the v2_50 tag, with its LICENSE and NOTICE. |

### Adapted code

| What | Where | From | Licence |
|---|---|---|---|
| OpenEXR reader (single-part scanline images; NONE, RLE, ZIPS, ZIP and PIZ compression) | `applications/studio/src/utils/hdri/exr.ts` | three.js's `EXRLoader` (`examples/jsm/loaders/EXRLoader.js`), which ports the [OpenEXR](https://github.com/AcademySoftwareFoundation/openexr) library's decompressors (ImfZip, ImfRle, ImfPizCompressor, ImfHuf, ImfWav) | MIT, © three.js authors; BSD-3-Clause, © Contributors to the OpenEXR Project |
| Advanced Terrain Erosion Filter and Phacelle Noise | `applications/creator/src/world/erosionFilter.ts`, `applications/creator/src/world/shaders/erosionFilterCommon.wgsl` | Rune Skovbo Johansen (Johansen, 2026a), ported to TypeScript and WGSL from Luke Mitchell's C# port ([lpmitchell/AdvancedTerrainErosion](https://github.com/lpmitchell/AdvancedTerrainErosion)) | MPL-2.0, © 2025 Rune Skovbo Johansen. Both files carry the MPL-2.0 notice; their source is in this repository. |

### Fonts and icons

| What | Where | Licence | Copyright |
|---|---|---|---|
| [Outfit](https://github.com/Outfitio/Outfit-Fonts) typeface | `applications/app-kit/src/assets/fonts/outfit/`, `applications/{studio,creator}/public/brand/outfit.ttf`; shipped in published games' pages | SIL Open Font License 1.1 (text bundled as `OFL.txt` / `outfit-OFL.txt`) | © 2021 The Outfit Project Authors |
| [Codicons](https://github.com/microsoft/vscode-codicons) icon font | Bundled by monaco-editor into the Studio build | CC-BY-4.0 | © Microsoft Corporation |
| [Feather](https://github.com/feathericons/feather) icons (eye, alert-triangle, folder, edit-2, rotate-cw and others) | `applications/app-kit/src/assets/filemanager.css`, `AssetExplorer.tsx`, `applications/studio/src/features/topbarIcons.tsx`, `assets/assetKinds.ts` | MIT | © Cole Bemis |

The other icons in Studio and Creator are drawn for Cleo.

---

## 3. Desktop app, Companion, host and MCP server

The desktop app (`applications/app-kit/desktop`) runs Studio; published desktop games run on the same shell. The
Companion (`applications/companion`) carries the MCP server (`applications/mcp`); the host (`applications/host`) runs
multiplayer sessions.

| Package | Version | Licence | Copyright | In | Used for |
|---|---|---|---|---|---|
| [Electron](https://www.electronjs.org) | 45.5.0 | MIT; Chromium, Node.js and the other components it ships keep their own licences, listed in Electron's `LICENSES.chromium.html` | © Electron contributors; © 2013-2020 GitHub Inc. | Desktop app, Companion, published desktop games | The application shell |
| [electron-updater](https://github.com/electron-userland/electron-builder) | 6.8.11 | MIT | © 2015 Loopline Systems | Desktop app, Companion | Updates from GitHub Releases |
| [electron-builder](https://github.com/electron-userland/electron-builder) | 24.13.3 (desktop), 26.18.0 (Companion build) | MIT | © 2015 Loopline Systems | Desktop app | Packaging installers, including published games' |
| [7zip-bin](https://github.com/develar/7zip-bin) | 5.2.0 | MIT (the wrapper); the 7-Zip program it carries (`7za`) is LGPL-2.1-or-later, with parts under BSD-3-Clause | © 2016 Vladimir Krivosheev; 7-Zip © Igor Pavlov | Desktop app (via electron-builder) | Archiving during packaging |
| [@fails-components/webtransport](https://github.com/fails-components/webtransport), with -transport-http3-quiche | 1.6.12 | BSD-3-Clause; bundles BoringSSL, quiche, abseil and zlib under their own licences (`LICENSE.chromium`, `LICENSE.envoy`) | © Marten Richter; © 2015 The Chromium Authors | Host | WebTransport for multiplayer |
| [@peculiar/x509](https://github.com/PeculiarVentures/x509) | 3.1.0 | MIT | © Peculiar Ventures | Host | Certificates |
| [reflect-metadata](https://github.com/rbuckton/reflect-metadata) | 0.2.2 | Apache-2.0 | © Microsoft Corporation (Ron Buckton) | Host | Decorator metadata |
| [ws](https://github.com/websockets/ws) | 8.23.0 (host), 8.22.1 (MCP) | MIT | © 2011 Einar Otto Stangvik | Host, MCP | WebSockets |
| [@modelcontextprotocol/server](https://github.com/modelcontextprotocol/typescript-sdk) (with -core) | 2.4.0 | Apache-2.0 (older contributions MIT) | © 2024-2025 Model Context Protocol a Series of LF Projects, LLC | MCP | The Cleo MCP server |
| [@xterm/headless](https://github.com/xtermjs/xterm.js), [@xterm/addon-serialize](https://github.com/xtermjs/xterm.js) | 6.0.0, 0.14.0 | MIT | © The xterm.js authors | MCP | Terminal state for the Claude panel |
| [node-pty](https://github.com/microsoft/node-pty) | 1.1.0 | MIT; bundles [ConPTY](https://github.com/microsoft/terminal) 1.23.251008001 (MIT, Microsoft) and [winpty](https://github.com/rprichard/winpty) (MIT, © 2011-2016 Ryan Prichard) | © 2012-2015 Christopher Jeffrey; Microsoft | MCP | Terminals |
| [TypeScript](https://github.com/microsoft/TypeScript) | 5.9.3 | Apache-2.0 | © Microsoft Corporation | MCP | Type information for the engine API |
| [zod](https://github.com/colinhacks/zod) | 4.6.7 | MIT | © 2025 Colin McDonnell | MCP | Tool input schemas |

Also shipped:
- **DirectX Shader Compiler** (`dxcompiler.dll`), from Electron's distribution, which the desktop build copies next
  to the executable for WebGPU on Windows. [DXC](https://github.com/microsoft/DirectXShaderCompiler) is distributed by
  Microsoft under the University of Illinois/NCSA Open Source License.
- **NSIS** ([Nullsoft Scriptable Install System](https://nsis.sourceforge.io)), which builds the Windows installers;
  zlib/libpng licence.

---

## 4. Every package, by licence

Every package each product ships, its own dependencies included: walked from each product's production dependencies,
each package counted once.

**Engine runtime**: 25 packages in all.

| Licence | Packages |
|---|---|
| MIT | 23 packages, among them the direct dependencies listed above |
| Apache-2.0 | `@dimforge/rapier3d-compat@0.21.0`, `ts-interface-checker@0.1.13` |

**Studio, Creator and app-kit**: 332 packages in all.

| Licence | Packages |
|---|---|
| MIT | 272 packages, among them the direct dependencies listed above |
| ISC | `d3-color@3.1.0`, `d3-dispatch@3.0.1`, `d3-drag@3.0.0`, `d3-interpolate@3.0.1`, `d3-selection@3.0.0`, `d3-timer@3.0.1`, `d3-transition@3.0.1`, `d3-zoom@3.0.0`, `inherits@2.0.4`, `minimatch@3.1.5`, `picocolors@1.1.1`, `semver@7.8.5`, `yaml@1.10.3` |
| BSD-2-Clause | `@javascript-obfuscator/escodegen@2.3.1`, `@javascript-obfuscator/estraverse@5.4.0`, `eslint-scope@8.4.0`, `esprima@4.0.1`, `esrecurse@4.3.0`, `estraverse@5.3.0`, `esutils@2.0.3`, `javascript-obfuscator@4.2.2`, `json-schema-typed@8.0.2` |
| BSD-3-Clause | `charenc@0.0.2`, `crypt@0.0.2`, `d3-ease@3.0.1`, `fast-uri@3.1.5`, `hoist-non-react-statics@3.3.2`, `md5@2.3.0`, `source-map@0.5.7`, `source-map@0.6.1` |
| Apache-2.0 | `@dimforge/rapier3d-compat@0.21.0`, `@mediapipe/tasks-vision@0.10.35`, `class-variance-authority@0.7.1`, `comlink@4.4.2`, `eslint-visitor-keys@4.2.1`, `lerc@3.0.0`, `reflect-metadata@0.2.2`, `ts-interface-checker@0.1.13`, `web-worker@1.5.0` |
| (Apache-2.0 OR MIT) | `@tauri-apps/api@2.13.0` |
| (MIT AND Zlib) | `pako@1.0.11`, `pako@2.2.0` |
| (MIT AND BSD-3-Clause) | `zstddec@0.2.0` |
| (MIT OR CC0-1.0) | `type-fest@5.8.0` |
| CC0-1.0 | `xml-utils@1.10.2` |
| (MIT OR GPL-3.0-or-later) | `jszip@3.10.2` |
| 0BSD | `tslib@2.8.1` |
| MPL-2.0 | `@ifc-lite/data@7.2.1`, `@ifc-lite/encoding@2.5.1`, `@ifc-lite/geo@0.2.1`, `@ifc-lite/geometry@10.1.0`, `@ifc-lite/ifcx@4.8.1`, `@ifc-lite/load-trace@0.4.1`, `@ifc-lite/mutations@4.2.3`, `@ifc-lite/parser@11.4.3`, `@ifc-lite/pointcloud@0.16.0`, `@ifc-lite/regex-guard@0.3.1`, `@ifc-lite/wasm@16.0.0`, `@ifc-lite/wasm-lifecycle@0.3.0`, `mediabunny@1.65.2`, `web-ifc@0.0.81` |

**Desktop app (packaging and updates)**: 182 packages in all.

| Licence | Packages |
|---|---|
| MIT | 130 packages, among them the direct dependencies listed above |
| ISC | `@isaacs/cliui@8.0.2`, `at-least-node@1.0.0`, `chownr@2.0.0`, `cliui@8.0.1`, `foreground-child@3.3.1`, `fs-minipass@2.1.0`, `fs.realpath@1.0.0`, `get-caller-file@2.0.5`, `glob@10.5.0`, `glob@7.2.3`, `graceful-fs@4.2.11`, `hosted-git-info@4.1.0`, `inflight@1.0.6`, `inherits@2.0.4`, `isexe@2.0.0`, `lru-cache@10.4.3`, `lru-cache@6.0.0`, `minimatch@3.1.5`, `minimatch@5.1.9`, `minimatch@9.0.9`, `minipass@3.3.6`, `minipass@5.0.0`, `once@1.4.0`, `picocolors@1.1.1`, `semver@7.7.4`, `semver@7.8.6`, `signal-exit@4.1.0`, `tar@6.2.1`, `which@2.0.2`, `wrappy@1.0.2`, `y18n@5.0.8`, `yallist@4.0.0`, `yargs-parser@21.1.1` |
| Apache-2.0 | `@malept/cross-spawn-promise@1.1.1`, `ejs@3.1.10`, `filelist@1.0.6`, `jake@10.9.4`, `typescript@5.9.3` |
| BlueOak-1.0.0 | `jackspeak@3.4.3`, `minipass@7.1.3`, `package-json-from-dist@1.0.1`, `path-scurry@1.11.1`, `sax@1.6.0` |
| BSD-2-Clause | `@electron/osx-sign@1.0.5`, `dotenv-expand@5.1.0`, `dotenv@9.0.2`, `uri-js@4.4.1` |
| (WTFPL OR MIT) | `utf8-byte-length@1.0.5` |
| BSD-3-Clause | `source-map@0.6.1` |
| Python-2.0 | `argparse@2.0.1` |
| WTFPL | `truncate-utf8-bytes@1.0.2` |
| WTFPL OR ISC | `sanitize-filename@1.6.4` |

**Companion**: 16 packages in all.

| Licence | Packages |
|---|---|
| MIT | 12 packages, among them the direct dependencies listed above |
| BlueOak-1.0.0 | `graceful-fs@4.2.12`, `sax@1.6.1` |
| ISC | `semver@7.7.4` |
| Python-2.0 | `argparse@2.0.1` |

**Host (multiplayer server)**: 92 packages in all.

| Licence | Packages |
|---|---|
| MIT | 65 packages, among them the direct dependencies listed above |
| ISC | `@isaacs/fs-minipass@4.0.1`, `chownr@1.1.4`, `cliui@8.0.1`, `get-caller-file@2.0.5`, `inherits@2.0.4`, `ini@1.3.8`, `once@1.4.0`, `semver@7.8.6`, `which@6.0.1`, `wrappy@1.0.2`, `y18n@5.0.8`, `yargs-parser@21.1.1` |
| BlueOak-1.0.0 | `chownr@3.0.0`, `graceful-fs@4.2.12`, `isexe@4.0.0`, `minipass@7.1.3`, `tar@7.5.23`, `yallist@5.0.0` |
| Apache-2.0 | `detect-libc@2.1.2`, `reflect-metadata@0.2.2`, `tunnel-agent@0.6.0` |
| BSD-3-Clause | `@fails-components/webtransport-transport-http3-quiche@1.6.12`, `@fails-components/webtransport@1.6.12`, `ieee754@1.2.1` |
| (BSD-2-Clause OR MIT OR Apache-2.0) | `rc@1.2.8` |
| (MIT OR WTFPL) | `expand-template@2.0.3` |
| 0BSD | `tslib@1.14.1` |

**MCP server**: 9 packages in all.

| Licence | Packages |
|---|---|
| MIT | 6 packages, among them the direct dependencies listed above |
| Apache-2.0 | `@modelcontextprotocol/core@2.4.0`, `@modelcontextprotocol/server@2.4.0`, `typescript@5.9.3` |

### The MIT packages, by name

<details><summary>Engine runtime: the 23 MIT packages</summary>

`@jridgewell/gen-mapping@0.3.13`, `@jridgewell/resolve-uri@3.1.2`, `@jridgewell/sourcemap-codec@1.5.5`, `@jridgewell/trace-mapping@0.3.31`, `any-promise@1.3.0`, `cannon-es@0.20.0`, `commander@4.1.1`, `fdir@6.5.0`, `gl-matrix@3.4.4`, `howler@2.2.4`, `jolt-physics@1.1.1`, `lines-and-columns@1.2.4`, `meshoptimizer@1.3.0`, `mz@2.7.0`, `object-assign@4.1.1`, `picomatch@4.0.5`, `pirates@4.0.7`, `sucrase@3.35.1`, `thenify-all@1.6.0`, `thenify@3.3.1`, `tinyglobby@0.2.17`, `uuid@14.0.2`, `yuka@0.7.8`

</details>

<details><summary>Studio, Creator and app-kit: the 259 MIT packages</summary>

`@babel/code-frame@7.29.7`, `@babel/generator@7.29.8`, `@babel/helper-globals@7.29.7`, `@babel/helper-module-imports@7.29.7`, `@babel/helper-string-parser@7.29.7`, `@babel/helper-validator-identifier@7.29.7`, `@babel/parser@7.29.8`, `@babel/runtime@7.29.7`, `@babel/template@7.29.7`, `@babel/traverse@7.29.8`, `@babel/types@7.29.8`, `@emotion/cache@10.0.29`, `@emotion/core@10.3.1`, `@emotion/css@10.0.27`, `@emotion/hash@0.8.0`, `@emotion/is-prop-valid@0.8.8`, `@emotion/memoize@0.7.4`, `@emotion/serialize@0.11.16`, `@emotion/sheet@0.9.4`, `@emotion/styled-base@10.3.0`, `@emotion/styled@10.3.0`, `@emotion/stylis@0.8.5`, `@emotion/unitless@0.7.5`, `@emotion/utils@0.11.3`, `@emotion/weak-memoize@0.2.5`, `@inversifyjs/common@1.3.3`, `@inversifyjs/core@1.3.4`, `@inversifyjs/reflect-metadata-utils@0.2.3`, `@jridgewell/gen-mapping@0.3.13`, `@jridgewell/resolve-uri@3.1.2`, `@jridgewell/sourcemap-codec@1.5.5`, `@jridgewell/trace-mapping@0.3.31`, `@react-dnd/asap@4.0.1`, `@react-dnd/invariant@2.0.0`, `@react-dnd/shallowequal@2.0.0`, `@svar-ui/comments-locales@2.6.0`, `@svar-ui/core-locales@2.6.0`, `@svar-ui/editor-locales@2.6.0`, `@svar-ui/filemanager-data-provider@2.6.0`, `@svar-ui/filemanager-locales@2.6.0`, `@svar-ui/filemanager-store@2.6.0`, `@svar-ui/filter-locales@2.6.0`, `@svar-ui/filter-store@2.6.0`, `@svar-ui/grid-data-provider@2.7.0`, `@svar-ui/grid-locales@2.7.0`, `@svar-ui/grid-store@2.7.0`, `@svar-ui/lib-data-provider@1.7.1`, `@svar-ui/lib-data-provider@1.7.2`, `@svar-ui/lib-dom@0.11.1`, `@svar-ui/lib-dom@0.12.1`, `@svar-ui/lib-dom@0.12.2`, `@svar-ui/lib-dom@0.13.1`, `@svar-ui/lib-react@1.2.2`, `@svar-ui/lib-react@1.3.0`, `@svar-ui/lib-state@1.9.6`, `@svar-ui/lib-state@1.9.7`, `@svar-ui/react-comments@2.6.0`, `@svar-ui/react-core@2.6.0`, `@svar-ui/react-editor@2.6.0`, `@svar-ui/react-filemanager@2.6.0`, `@svar-ui/react-filter@2.6.0`, `@svar-ui/react-grid@2.7.0`, `@svar-ui/react-menu@2.6.0`, `@svar-ui/react-tasklist@2.6.0`, `@svar-ui/react-toolbar@2.6.0`, `@svar-ui/react-uploader@2.6.0`, `@svar-ui/tasklist-locales@2.6.0`, `@svar-ui/uploader-locales@2.5.3`, `@types/d3-color@3.1.3`, `@types/d3-drag@3.0.7`, `@types/d3-interpolate@3.0.4`, `@types/d3-selection@3.0.11`, `@types/d3-transition@3.0.9`, `@types/d3-zoom@3.0.8`, `@types/dom-mediacapture-transform@0.1.12`, `@types/dom-webcodecs@0.1.13`, `@types/minimatch@3.0.5`, `@types/parse-json@4.0.2`, `@types/validator@13.15.10`, `@xterm/addon-fit@0.11.0`, `@xterm/addon-webgl@0.19.0`, `@xterm/xterm@6.0.0`, `@xyflow/react@12.11.3`, `@xyflow/system@0.0.80`, `acorn@8.15.0`, `ajv-formats@3.0.1`, `ajv@8.20.0`, `ansi-styles@4.3.0`, `any-promise@1.3.0`, `array-differ@3.0.0`, `array-union@2.1.0`, `arrify@2.0.1`, `assert@2.1.0`, `atomically@2.1.1`, `available-typed-arrays@1.0.7`, `babel-plugin-emotion@10.2.2`, `babel-plugin-macros@2.8.0`, `babel-plugin-syntax-jsx@6.18.0`, `balanced-match@1.0.2`, `brace-expansion@1.1.18`, `buffer-from@1.1.2`, `call-bind-apply-helpers@1.0.2`, `call-bind@1.0.9`, `call-bound@1.0.4`, `callsites@3.1.0`, `cannon-es@0.20.0`, `chalk@4.1.2`, `chance@1.1.13`, `char-regex@1.0.2`, `class-validator@0.14.3`, `classcat@5.0.5`, `clsx@2.1.1`, `color-convert@2.0.1`, `color-name@1.1.4`, `commander@12.1.0`, `commander@4.1.1`, `concat-map@0.0.1`, `conf@15.0.2`, `console-feed@3.8.0`, `convert-source-map@1.9.0`, `core-util-is@1.0.3`, `cosmiconfig@6.0.0`, `csstype@2.6.21`, `debounce-fn@6.0.0`, `debug@4.4.3`, `deep-is@0.1.4`, `define-data-property@1.1.4`, `define-properties@1.2.1`, `dnd-core@14.0.1`, `dockview-core@7.0.4`, `dockview-react@7.0.4`, `dockview@7.0.4`, `dot-prop@10.2.0`, `dunder-proto@1.0.1`, `emotion-theming@10.3.0`, `env-paths@3.0.0`, `error-ex@1.3.4`, `es-define-property@1.0.1`, `es-errors@1.3.0`, `es-object-atoms@1.1.2`, `escape-string-regexp@1.0.5`, `fast-deep-equal@3.1.3`, `fast-levenshtein@2.0.6`, `fdir@6.5.0`, `find-root@1.1.0`, `for-each@0.3.5`, `function-bind@1.1.2`, `generator-function@2.0.1`, `get-intrinsic@1.3.0`, `get-proto@1.0.1`, `gl-matrix@3.4.4`, `gopd@1.2.0`, `has-flag@4.0.0`, `has-property-descriptors@1.0.2`, `has-symbols@1.1.0`, `has-tostringtag@1.0.2`, `hasown@2.0.4`, `howler@2.2.4`, `immediate@3.0.6`, `import-fresh@3.3.1`, `inversify@6.1.4`, `is-arguments@1.2.0`, `is-arrayish@0.2.1`, `is-buffer@1.1.6`, `is-callable@1.2.7`, `is-core-module@2.16.2`, `is-dom@1.1.0`, `is-generator-function@1.1.2`, `is-nan@1.3.2`, `is-object@1.0.2`, `is-regex@1.2.1`, `is-typed-array@1.1.15`, `is-window@1.0.2`, `isarray@1.0.0`, `jolt-physics@1.1.1`, `js-string-escape@1.0.1`, `js-tokens@4.0.0`, `jsesc@3.1.0`, `json-parse-even-better-errors@2.3.1`, `json-schema-traverse@1.0.0`, `levn@0.3.0`, `libphonenumber-js@1.13.11`, `lie@3.3.0`, `lip-sync-engine@2.0.1`, `lines-and-columns@1.2.4`, `linkifyjs@2.1.9`, `loose-envify@1.4.0`, `marked@18.2.0`, `math-intrinsics@1.1.0`, `memoize-one@5.2.1`, `meshoptimizer@1.3.0`, `mimic-function@5.0.1`, `mkdirp@3.0.1`, `monaco-editor@0.52.2`, `ms@2.1.3`, `multimatch@5.0.0`, `mz@2.7.0`, `object-assign@4.1.1`, `object-is@1.1.6`, `object-keys@1.1.1`, `object.assign@4.1.7`, `optionator@0.8.3`, `parent-module@1.0.1`, `parse-json@5.2.0`, `path-parse@1.0.7`, `path-type@4.0.0`, `picomatch@4.0.5`, `pirates@4.0.7`, `possible-typed-array-names@1.1.0`, `prelude-ls@1.1.2`, `process-nextick-args@2.0.1`, `process@0.11.10`, `prop-types@15.8.1`, `react-arborist@3.16.0`, `react-dnd-html5-backend@14.1.0`, `react-dnd@14.0.5`, `react-dom@18.3.1`, `react-inline-center@1.0.1`, `react-inspector@5.1.1`, `react-is@16.13.1`, `react-window@1.8.11`, `react@18.3.1`, `readable-stream@2.3.8`, `redux@4.2.1`, `redux@5.0.1`, `require-from-string@2.0.2`, `resolve-from@4.0.0`, `resolve@1.22.12`, `safe-buffer@5.1.2`, `safe-regex-test@1.1.0`, `scheduler@0.23.2`, `set-function-length@1.2.2`, `setimmediate@1.0.5`, `source-map-support@0.5.21`, `string-template@1.0.0`, `string_decoder@1.1.1`, `stringz@2.1.0`, `stubborn-fs@2.0.0`, `stubborn-utils@1.0.2`, `sucrase@3.35.1`, `supports-color@7.2.0`, `supports-preserve-symlinks-flag@1.0.0`, `tagged-tag@1.0.0`, `tailwind-merge@3.6.0`, `thenify-all@1.6.0`, `thenify@3.3.1`, `tinyglobby@0.2.17`, `type-check@0.3.2`, `uint8array-extras@1.5.0`, `use-sync-external-store@1.6.0`, `util-deprecate@1.0.2`, `util@0.12.5`, `uuid@14.0.2`, `validator@13.15.35`, `when-exit@2.1.5`, `which-typed-array@1.1.22`, `word-wrap@1.2.5`, `xatlasjs@0.2.0`, `yuka@0.7.8`, `zustand@4.5.7`

</details>

<details><summary>Desktop app (packaging and updates): the 130 MIT packages</summary>

`7zip-bin@5.2.0`, `@develar/schema-utils@2.6.5`, `@electron/asar@3.4.1`, `@electron/notarize@2.2.1`, `@electron/universal@1.5.1`, `@malept/flatpak-bundler@0.4.0`, `@pkgjs/parseargs@0.11.0`, `@tootallnate/once@2.0.1`, `@types/debug@4.1.13`, `@types/fs-extra@9.0.13`, `@types/ms@2.1.0`, `@types/node@24.19.4`, `@xmldom/xmldom@0.9.10`, `agent-base@6.0.2`, `ajv-keywords@3.5.2`, `ajv@6.15.0`, `ansi-regex@5.0.1`, `ansi-regex@6.2.2`, `ansi-styles@4.3.0`, `ansi-styles@6.2.3`, `app-builder-bin@4.0.0`, `app-builder-lib@24.13.3`, `async-exit-hook@2.0.1`, `async@3.2.6`, `asynckit@0.4.0`, `balanced-match@1.0.2`, `base64-js@1.5.1`, `bluebird-lst@1.0.9`, `bluebird@3.7.2`, `brace-expansion@1.1.15`, `brace-expansion@2.1.1`, `buffer-equal@1.0.1`, `buffer-from@1.1.2`, `builder-util-runtime@9.2.4`, `builder-util-runtime@9.7.0`, `builder-util@24.13.1`, `call-bind-apply-helpers@1.0.2`, `chalk@4.1.2`, `chromium-pickle-js@0.2.0`, `ci-info@3.9.0`, `color-convert@2.0.1`, `color-name@1.1.4`, `combined-stream@1.0.8`, `commander@5.1.0`, `compare-version@0.1.2`, `concat-map@0.0.1`, `config-file-ts@0.2.6`, `cross-spawn@7.0.6`, `debug@4.4.3`, `delayed-stream@1.0.0`, `dir-compare@3.3.0`, `dmg-builder@24.13.3`, `dunder-proto@1.0.1`, `eastasianwidth@0.2.0`, `electron-builder@24.13.3`, `electron-publish@24.13.1`, `electron-updater@6.8.11`, `emoji-regex@8.0.0`, `emoji-regex@9.2.2`, `err-code@2.0.3`, `es-define-property@1.0.1`, `es-errors@1.3.0`, `es-object-atoms@1.1.2`, `es-set-tostringtag@2.1.0`, `escalade@3.2.0`, `fast-deep-equal@3.1.3`, `fast-json-stable-stringify@2.1.0`, `form-data@4.0.6`, `fs-extra@10.1.0`, `fs-extra@9.1.0`, `function-bind@1.1.2`, `get-intrinsic@1.3.0`, `get-proto@1.0.1`, `gopd@1.2.0`, `has-flag@4.0.0`, `has-symbols@1.1.0`, `has-tostringtag@1.0.2`, `hasown@2.0.4`, `http-proxy-agent@5.0.0`, `https-proxy-agent@5.0.1`, `iconv-lite@0.6.3`, `is-ci@3.0.1`, `is-fullwidth-code-point@3.0.0`, `isbinaryfile@4.0.10`, `isbinaryfile@5.0.7`, `js-yaml@4.3.0`, `json-schema-traverse@0.4.1`, `json5@2.2.3`, `jsonfile@6.2.1`, `lazy-val@1.0.5`, `lodash.escaperegexp@4.1.2`, `lodash.isequal@4.5.0`, `lodash@4.18.1`, `math-intrinsics@1.1.0`, `mime-db@1.52.0`, `mime-types@2.1.35`, `mime@2.6.0`, `minimist@1.2.8`, `minizlib@2.1.2`, `mkdirp@1.0.4`, `ms@2.1.3`, `path-is-absolute@1.0.1`, `path-key@3.1.1`, `plist@3.1.1`, `promise-retry@2.0.1`, `punycode@2.3.1`, `read-config-file@6.3.2`, `require-directory@2.1.1`, `retry@0.12.0`, `safer-buffer@2.1.2`, `shebang-command@2.0.0`, `shebang-regex@3.0.0`, `simple-update-notifier@2.0.0`, `source-map-support@0.5.21`, `stat-mode@1.0.0`, `string-width@4.2.3`, `string-width@5.1.2`, `strip-ansi@6.0.1`, `strip-ansi@7.2.0`, `supports-color@7.2.0`, `temp-file@3.4.0`, `tiny-typed-emitter@2.1.0`, `tmp-promise@3.0.3`, `tmp@0.2.7`, `undici-types@7.24.6`, `universalify@2.0.1`, `wrap-ansi@7.0.0`, `wrap-ansi@8.1.0`, `xmlbuilder@15.1.1`, `yargs@17.7.3`

</details>

<details><summary>Companion: the 12 MIT packages</summary>

`builder-util-runtime@9.7.0`, `debug@4.4.3`, `electron-updater@6.8.11`, `fs-extra@10.1.0`, `js-yaml@4.3.2`, `jsonfile@6.2.1`, `lazy-val@1.0.5`, `lodash.escaperegexp@4.1.2`, `lodash.isequal@4.5.0`, `ms@2.1.3`, `tiny-typed-emitter@2.1.0`, `universalify@2.0.1`

</details>

<details><summary>Host (multiplayer server): the 65 MIT packages</summary>

`@peculiar/asn1-asym-key@3.1.0`, `@peculiar/asn1-cms@3.1.0`, `@peculiar/asn1-csr@3.1.0`, `@peculiar/asn1-ecc@3.1.0`, `@peculiar/asn1-pfx@3.1.0`, `@peculiar/asn1-pkcs8@3.1.0`, `@peculiar/asn1-pkcs9@3.1.0`, `@peculiar/asn1-rsa@3.1.0`, `@peculiar/asn1-x509-attr@3.1.0`, `@peculiar/asn1-x509-post-quantum@3.1.0`, `@peculiar/asn1-x509@3.1.0`, `@peculiar/utils@4.1.1`, `@peculiar/x509@3.1.0`, `@types/debug@4.1.13`, `@types/ms@2.1.0`, `ansi-regex@5.0.1`, `ansi-styles@4.3.0`, `base64-js@1.5.1`, `bindings@1.5.0`, `bl@4.1.0`, `buffer@5.7.1`, `cmake-js@8.0.0`, `color-convert@2.0.1`, `color-name@1.1.4`, `debug@4.4.3`, `decompress-response@6.0.0`, `deep-extend@0.6.0`, `emoji-regex@8.0.0`, `end-of-stream@1.4.5`, `escalade@3.2.0`, `file-uri-to-path@1.0.0`, `fs-constants@1.0.0`, `fs-extra@11.4.1`, `github-from-package@0.0.0`, `is-fullwidth-code-point@3.0.0`, `jsonfile@6.2.1`, `mimic-response@3.1.0`, `minimist@1.2.8`, `minizlib@3.1.0`, `mkdirp-classic@0.5.3`, `ms@2.1.3`, `napi-build-utils@2.0.0`, `node-abi@3.102.0`, `node-addon-api@7.1.1`, `node-api-headers@1.9.0`, `prebuild-install@7.1.3`, `pump@3.0.4`, `readable-stream@3.6.2`, `require-directory@2.1.1`, `safe-buffer@5.2.1`, `simple-concat@1.0.1`, `simple-get@4.0.1`, `string-width@4.2.3`, `string_decoder@1.3.0`, `strip-ansi@6.0.1`, `strip-json-comments@2.0.1`, `tar-fs@2.1.5`, `tar-stream@2.2.0`, `tsyringe@4.10.0`, `universalify@2.0.1`, `url-join@4.0.1`, `util-deprecate@1.0.2`, `wrap-ansi@7.0.0`, `ws@8.23.0`, `yargs@17.7.3`

</details>

<details><summary>MCP server: the 6 MIT packages</summary>

`@xterm/addon-serialize@0.14.0`, `@xterm/headless@6.0.0`, `node-addon-api@7.1.1`, `node-pty@1.1.0`, `ws@8.22.1`, `zod@4.6.7`

</details>

---

## 5. Build, test and CI tools

Used to build, test and release Cleo; none of them ships, except the CSS Tailwind generates.

| Tool | Version | Licence | Copyright |
|---|---|---|---|
| [TypeScript](https://github.com/microsoft/TypeScript) | 5.9.3 | Apache-2.0 | © Microsoft Corporation |
| [Vite](https://vite.dev), [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react) | 7.3.6, 5.2.0 | MIT | © 2019-present VoidZero Inc. and Vite contributors; © 2019-present Yuxi (Evan) You and Vite contributors |
| [Vitest](https://vitest.dev), [@vitest/coverage-istanbul](https://vitest.dev) | 3.2.7 | MIT | © 2021-present Vitest Team |
| [Tailwind CSS](https://tailwindcss.com) | 3.4.19 | MIT | © Tailwind Labs, Inc. (its generated CSS, preflight reset included, ships in Studio and Creator) |
| [PostCSS](https://postcss.org), [Autoprefixer](https://github.com/postcss/autoprefixer) | 8.5.26, 10.5.4 | MIT | © 2013 Andrey Sitnik |
| [concurrently](https://github.com/open-cli-tools/concurrently) | 8.2.2 | MIT | © 2015 Kimmo Brunfeldt |
| [cross-env](https://github.com/kentcdodds/cross-env) | 7.0.3 | MIT | © 2017 Kent C. Dodds |
| [jszip](https://github.com/Stuk/jszip) | 3.10.2 | MIT (chosen from MIT OR GPL-3.0-or-later) | © 2009-2016 Stuart Knightley and others |
| [@webgpu/types](https://github.com/gpuweb/types) | 0.1.72, 0.1.74 | BSD-3-Clause | © 2022 WebGPU Developers |
| [ktx-parse](https://github.com/donmccurdy/KTX-Parse) (tests: checks the engine's KTX2 reader) | 2.0.0 | MIT | © 2020 Don McCurdy |
| [@types/howler, @types/uuid, @types/webgl2, @types/yuka, @types/react, @types/react-dom, @types/node, @types/ws](https://github.com/DefinitelyTyped/DefinitelyTyped) | | MIT | © Microsoft Corporation |
| [@modelcontextprotocol/client](https://github.com/modelcontextprotocol/typescript-sdk) | 2.4.0 | Apache-2.0 | © 2024-2025 Model Context Protocol a Series of LF Projects, LLC |
| [Rust](https://www.rust-lang.org) and [wasm-bindgen](https://github.com/rustwasm/wasm-bindgen) (to build naga) | | MIT OR Apache-2.0 | © The Rust Project Developers; © 2014 Alex Crichton |
| [FFmpeg](https://ffmpeg.org) (`tools/docsMedia`, to make the docs' GIFs and PNGs) | | LGPL-2.1-or-later (GPL for some builds) | © the FFmpeg developers |
| [Pillow](https://python-pillow.org) (`tools/buildLensDirt.py`) | | MIT-CMU (HPND) | © 1997-2011 Secret Labs AB, © 1995-2011 Fredrik Lundh and contributors, © 2010 Jeffrey A. Clark and contributors |
| [GitHub Actions](https://github.com/actions): checkout, setup-node, cache, upload-artifact, download-artifact | v4 | MIT | © GitHub, Inc. |
| [cloudflare/wrangler-action](https://github.com/cloudflare/wrangler-action) | v3 | Apache-2.0 / MIT | © Cloudflare, Inc. |
| [FirebaseExtended/action-hosting-deploy](https://github.com/FirebaseExtended/action-hosting-deploy) | v0 | Apache-2.0 | © Google LLC |

---

## 6. Example projects and prefabs

### BIM Viewer: the IFC models

The six models of the BIM Viewer example (`examples/bim`, five buildings and a bridge) were imported in Studio from public IFC sample files,
taken from the public test set of ThatOpen's web-ifc (`tests/ifcfiles/public` in
[ThatOpen/engine_web-ifc](https://github.com/ThatOpen/engine_web-ifc)). Each file keeps the authors and licence of its
original publication, and the project confirmed that each may be redistributed in the example.

| Model | File | Made with | Original source | Terms |
|---|---|---|---|---|
| Duplex | `duplex.ifc` (IFC2X3, 2011) | Autodesk Revit Architecture 2011 | NIBS buildingSMART alliance, Common Building Information Model Files (Duplex Apartment) | as published by its source; redistribution confirmed |
| Office | `Office_A_20110811.ifc` (IFC2X3, 2011) | Autodesk Revit Architecture 2011 | NIBS buildingSMART alliance, Common Building Information Model Files (Office Building) | as published by its source; redistribution confirmed |
| Dental Clinic | `dental_clinic.ifc` (IFC2X3, 2011) | Autodesk Revit Architecture 2011 | NIBS buildingSMART alliance, Common Building Information Model Files (Medical-Dental Clinic) | as published by its source; redistribution confirmed |
| Institute | `C20-Institute-Var-2.ifc` (IFC4) | Graphisoft ArchiCAD 20 | Karlsruhe Institute of Technology (KIT), Institute for Automation and Applied Informatics, IFC examples (AC20-Institute-Var-2) | as published by its source; redistribution confirmed |
| Digital Hub | `FM_ARC_DigitalHub.ifc` (IFC4, 2020) | Autodesk Revit 2019 | web-ifc's public test set | as published by its source; redistribution confirmed |
| Bridge | `ifcbridge-model01.ifc` (IFC4X2, 2019) | IFC Tools Project's IFC Java Toolbox | IFC Tools Project (ifctoolsproject.com), IFC Bridge example model | as published by its source; redistribution confirmed |

### BIM Viewer: the skies and materials

The BIM Viewer's four skies and five of its materials come from [Poly Haven](https://polyhaven.com), CC0 1.0
(https://polyhaven.com/license): no attribution required, credited all the same, in the example's browser ("Skies and
materials: Poly Haven (CC0)") and in each texture's provenance. The skies are the HDRIs at 2K, made 2:1 panorama
textures as Studio's Poly Haven addon makes them; the materials are 1K texture sets (colour, OpenGL normal, packed
ambient occlusion, roughness and metalness).

| In the example | Poly Haven asset | Authors (as Poly Haven credits them) |
|---|---|---|
| Sky: Clear | [Kloofendal 48d Partly Cloudy (Pure Sky)](https://polyhaven.com/a/kloofendal_48d_partly_cloudy_puresky) | Greg Zaal, Jarod Guest |
| Sky: Overcast | [Overcast Soil (Pure Sky)](https://polyhaven.com/a/overcast_soil_puresky) | Jarod Guest, Sergej Majboroda |
| Sky: Sunset | [Belfast Sunset (Pure Sky)](https://polyhaven.com/a/belfast_sunset_puresky) | Greg Zaal, Dimitrios Savva, Jarod Guest |
| Sky: Studio | [Studio Small 08](https://polyhaven.com/a/studio_small_08) | Sergej Majboroda |
| Slabs, footings, columns, beams, stairs | [Concrete Floor 02](https://polyhaven.com/a/concrete_floor_02) | Rob Tuytel |
| Walls | [Painted Plaster Wall](https://polyhaven.com/a/painted_plaster_wall) | Amal Kumar |
| Ceilings and coverings | [White Plaster 02](https://polyhaven.com/a/white_plaster_02) | Rob Tuytel |
| Doors | [Wood Table 001](https://polyhaven.com/a/wood_table_001) | Dimitrios Savva, Rico Cilliers |
| Railings, bearings | [Metal Plate](https://polyhaven.com/a/metal_plate) | Rob Tuytel |

### Scientific Visualization: the heart scans

The twenty heart MRI scans and their left atrium labels in the Scientific Visualization example (`examples/sciviz`,
`la_003` to `la_030`) are the training cases of Task 02 (Heart) of the Medical Segmentation Decathlon, from King's
College London, imported in Studio from their NIfTI files. Licensed under
[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/): the converted scans the example carries are under the
same licence.

Antonelli, M., Reinke, A., Bakas, S., Farahani, K., Kopp-Schneider, A., Landman, B. A., … Cardoso, M. J. (2022). The
Medical Segmentation Decathlon. *Nature Communications, 13*, 4128. https://doi.org/10.1038/s41467-022-30695-9

Simpson, A. L., Antonelli, M., Bakas, S., Bilello, M., Farahani, K., van Ginneken, B., … Cardoso, M. J. (2019). A large
annotated medical image dataset for the development and evaluation of segmentation algorithms. *arXiv:1902.09063*.
http://medicaldecathlon.com

### Scientific Visualization: the point cloud and the captures

The example does not carry these: its Point Cloud and Gaussian Splats scenes read them from where they are published
as the scenes open (`examples/sciviz/Assets/Viewer/Scripts/Datasets.ts` lists the addresses).

| Dataset | File | Source | Licence |
|---|---|---|---|
| Autzen Stadium, Eugene, Oregon (airborne lidar, classified) | `autzen-classified.copc.laz`, and `autzen-classified-no-ground.copc.laz` without its ground points | PDAL sample data, hosted by Hobu, Inc. (`s3.amazonaws.com/hobu-lidar`) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| Raccoon family, Horned lizard (Gaussian splat captures) | `racoonfamily.spz`, `hornedlizard.spz` | Niantic, [nianticlabs/spz](https://github.com/nianticlabs/spz) samples, commit `bf305418722bb0663a3074f3828699df44b8c1d2` | MIT |

### Prefabs: Shooter Core's guns and target

The Rifle, the Pistol and the Target Dummy's board in the Shooter Core prefab (`prefabs/shooter-core`) are models
from Kenney's [Blaster Kit](https://kenney.nl/assets/blaster-kit) (`blaster-d`, `blaster-a`, `target-large`),
[CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) (no attribution required; credited here gladly). Each
prefab also credits them in its `prefab.json`, and a project that installs the prefab lists them in its credits.

### Prefabs: Third Person's mannequin and animations

The mannequin and its animations in the Third Person prefab (`prefabs/third-person`), which Third Person Shooter
uses too, are from Quaternius's [Universal Animation Library](https://quaternius.com/packs/universalanimationlibrary.html)
(Standard edition), [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) (no attribution required; credited
here gladly). Fifteen of its clips are kept: sprint, the jump, crouching, interact, a hit, a death and the pistol set.

### Prefabs: Third Person's walking, jogging and idle clips, Fine Motion's crouched clips

The idle, walk and jog clips in the Third Person prefab (`prefabs/third-person`, `/Prefabs/Third Person/Motion Capture`),
forward, backward and to either side, are loops cut from the Neutral takes of the 100STYLE dataset and retargeted onto
the mannequin, licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Each prefab that carries them
credits the dataset in its `prefab.json`, and a game that ships them lists it in its `CREDITS.txt`.

The crouched clips in the Third Person Fine Motion prefab (`prefabs/third-person-fine-motion`, `Crouched Stand` and
`Crouched Walk Forward`, `Back`, `Left` and `Right` in `/Prefabs/Third Person Fine Motion/Motion Capture`) are cut from
the same dataset's Crouched takes, the backward one played in reverse, retargeted onto the mannequin, under the same
license and credited the same way.

Mason, I., Starke, S., & Komura, T. (2022). *100STYLE dataset* [Data set]. Zenodo.
https://doi.org/10.5281/zenodo.8127870

The dataset accompanies Mason, I., Starke, S., & Komura, T. (2022). Real-time style modelling of human locomotion via
feature-wise transformations and local motion phases. *Proceedings of the ACM on Computer Graphics and Interactive
Techniques, 5*(1). Project page: https://www.ianxmason.com/100style/

---

## 7. Services

| Service | Used by | Terms |
|---|---|---|
| [ambientCG](https://ambientcg.com) API v3 and downloads (`ambientcg.com`, `acg-download.struffelproductions.com`, card images from `acg-media.struffelproductions.com`) | Studio's asset sources (the ambientCG addon, desktop app only: the API and download links send no CORS headers, so the desktop app makes the requests) | Assets CC0 ([license](https://docs.ambientcg.com/license/)). No credit is required; the browser shows the one ambientCG suggests, **Created using resources from ambientCG**. Requests name the software making them (`CleoEngine` user agent), one page at a time. Logo: the sphere symbol of the full-colour logo on ambientCG's [brand page](https://docs.ambientcg.com/brand/), cropped to the symbol and otherwise unaltered (`applications/studio/src/addons/ambientCg/logo.png`), shown only beside ambientCG's name to refer to it, implying no endorsement, as the brand page allows. |
| [Poly Haven](https://polyhaven.com) API and CDN (`api.polyhaven.com`, `cdn.polyhaven.com`, `dl.polyhaven.org`) | Studio's asset sources | Assets CC0. Poly Haven asks that its API is credited where what it brings is shown: **Powered by Poly Haven**. Requests name the software making them (`CleoEngine` user agent). Logo: the Colored Icon of the [Poly Haven Logo Kit](https://polyhaven.com/logo), unaltered (`applications/studio/src/addons/polyHaven/logo.svg`), shown only beside Poly Haven's name to credit it. The logo is not CC0: attribution use only, its shape and colours unchanged. |
| [Sketchfab](https://sketchfab.com) Data and Download APIs (`api.sketchfab.com`, `sketchfab.com/settings/password` for the user's own token) | Studio's asset sources (the Sketchfab addon) | [Sketchfab API Agreement](https://sketchfab.com/developers/terms) and [Download API guidelines](https://sketchfab.com/developers/download-api/guidelines): each model's license and author shown, and **Models provided by Sketchfab**. Each model keeps its own license (Publish writes CREDITS.txt). Logo: `sketchfab-logo.svg` from the [Sketchfab press kit](https://sketchfab.com/press), unaltered (`applications/studio/src/addons/sketchfab/logo.svg`), shown only beside Sketchfab's name to credit it, as the press page allows. |
| [GitHub](https://github.com) Releases and API | Desktop and Companion updates, example data, CI releases | GitHub Terms of Service |
| [Cloudflare Workers](https://workers.cloudflare.com) | The examples download worker | Cloudflare Terms of Service |
| [Firebase Hosting](https://firebase.google.com/products/hosting) | studio.cleoengine.com and creator.cleoengine.com | Google / Firebase Terms of Service |
| [Edgegap](https://edgegap.com) and Agones / Kubernetes | Multiplayer server allocation (`applications/host`) | Edgegap Terms of Service; Agones and Kubernetes are Apache-2.0 |

---

## 8. Techniques and research

Each technique Cleo implements from published work, with where it lives and its source. Shader paths (`.wgsl`) are
relative to `src/graphics/shaders/wgsl/`.

### Lighting and materials

- **Microfacet BRDF**: Cook-Torrance specular with the GGX (Trowbridge-Reitz) distribution and height-correlated Smith
  visibility, Schlick's Fresnel. `chunks/pbrLighting.wgsl`, `deferredLighting.wgsl`, `chunks/pbrForward.wgsl`,
  `brdf.wgsl`, `spriteLit.wgsl`, `chunks/particleDraw.wgsl`. (Cook & Torrance, 1982; Heitz, 2014; Schlick, 1994; Trowbridge & Reitz, 1975; Walter et al., 2007)
- **Burley diffuse**, normalised. `chunks/pbrLighting.wgsl`. (Burley, 2012)
- **Split-sum image-based lighting**: the BRDF integration LUT and the importance-sampled prefilter, with
  PDF-based mip selection; Karis's analytic environment-BRDF fit for particles and sprites. `brdf.wgsl`,
  `prefilter.wgsl`, `prefilterOct.wgsl`, `chunks/importanceSample.wgsl`. (Colbert & Křivánek, 2008; Hammersley & Handscomb, 1964; Karis, 2013, 2014b)
- **Multiple-scattering energy compensation**. `chunks/pbrLighting.wgsl`. (Fdez-Agüera, 2019; Kulla & Conty, 2017)
- **Specular and horizon occlusion**. `chunks/pbrLighting.wgsl`. (Lagarde & de Rousiers, 2014; Russell, 2014)
- **Photometric light units, EV100 and pre-exposure**. `src/graphics/preExposure.ts`, `src/graphics/lightPresets.ts`.
  (Guy & Agopian, n.d.; Lagarde & de Rousiers, 2014)
- **Sphere and tube lights** by the representative point. `chunks/pbrLighting.wgsl`. (Karis, 2013)
- **Polygonal area lights** with linearly transformed cosines. `chunks/areaLights.wgsl`, `src/graphics/ltcTables.ts`,
  `src/graphics/areaLightMath.ts`. (Heitz et al., 2016; Hill & Heitz, 2016)
- **Spherical-harmonics irradiance** (L2). `chunks/shIrradiance.wgsl`, `src/graphics/shProject.ts`,
  `src/graphics/render/probeLighting.ts`, `src/graphics/render/sky.ts`. (Ramamoorthi & Hanrahan, 2001)
- **Parallax-corrected local cubemaps** and probe blending. `deferredLighting.wgsl`. (Lagarde & de Rousiers, 2014; Lagarde & Zanuttini, 2012)
- **Octahedral normal encoding**. `chunks/octNormal.wgsl`, `src/graphics/render/reflectionAtlas.ts`. (Cigolle et al., 2014)
- **Tangent frames**: per-vertex tangents with handedness; derivative-based frames where there are none.
  `src/core/geometry.ts`, `chunks/particleDraw.wgsl`. (Lengyel, 2004; Schüler, 2013)
- **Blinn-Phong** forward shading. `chunks/blinnPhongForward.wgsl`. (Blinn, 1977; Phong, 1975)
- **Half-Lambert and the ambient cube**. `chunks/particleDraw.wgsl`, `spriteLit.wgsl`,
  `src/graphics/render/gi/giLighting.ts`. (Mitchell et al., 2006)
- **Cel shading**. `chunks/celForward.wgsl`. (Lake et al., 2000)
- **Parallax occlusion mapping** with curved silhouettes, the view-dependent step count and the mip-limited search.
  `chunks/parallax.wgsl`. (de Vries, n.d.; Drobot, 2010; Oliveira & Policarpo, 2005; Tatarchuk, 2006b)
- **Specular antialiasing**: geometric (screen-space normal variance) and from normal-map mips. `chunks/modelVarying.wgsl`.
  (Kaplanyan et al., 2016; Neubelt & Pettineo, 2013; Toksvig, 2005; Tokuyoshi & Kaplanyan, 2019)
- **Mip-aware alpha test** and alpha-coverage-preserving mips. `chunks/alphaCutout.wgsl`,
  `applications/studio/src/utils/lodTextures.ts`. (Castaño, 2010; Golus, n.d.)
- **Colour temperature to RGB**. `src/graphics/colorTemperature.ts`. (Helland, 2012)

- **Material extras** (Studio's Extras card, `src/graphics/materialExtras.ts`): Subsurface's per-channel wrapped
  diffuse and back-light, Clearcoat's second lobe with Kelemen visibility, Anisotropy's GGX and correlated visibility
  with Filament's bent reflection normal and a Kajiya-Kay strand highlight for the classic models, Iridescence's
  thin-film Fresnel, Wetness's darkening and gloss, and the deferred pass's anisotropy direction stored in a
  normal-built basis. `chunks/materialExtras.wgsl`, `chunks/materialExtrasLit.wgsl`, `chunks/materialExtrasLighting.wgsl`,
  `deferredLighting.wgsl`. (Barré-Brisebois & Bouchard, 2011; Belcour & Barla, 2017; Burley, 2012; Duff et al., 2017;
  Green, 2004; Guy & Agopian, n.d.; Heitz, 2014; Kajiya & Kay, 1989; Kelemen & Szirmay-Kalos, 2001; Lagarde, 2013a)
- **Transparency extras and fog on transparents**: Refraction as glTF's transmission model in screen space (the
  surface's diffuse scaled by its coverage, the rest weighted by 1 - F, Beer-Lambert absorption over the thickness,
  the dispersion spread of KHR_materials_dispersion); the height fog and the froxel fog baked into one atlas and read
  per transparent fragment. `chunks/materialExtrasTransparency.wgsl`, `chunks/transparentFog.wgsl`,
  `transparentFogBuild.wgsl`, `src/graphics/render/transparentFog.ts`. (Hillaire, 2015; The Khronos Group, n.d.;
  Wronski, 2014)
- **Import material rules**: glTF 2.0's metal/rough rules (alpha modes, factors that scale their maps) and its
  transmission, volume, index, specular and unlit extensions read as their specifications define them; spec/gloss
  converted to metal/rough by the `solveMetallic` method of the spec/gloss extension's conversion example; FBX opacity
  and OBJ roughness by the conventions of Blender's importers; the MTL keys by the format's description and its PBR
  extension. Implemented from the published descriptions, no code copied. `src/graphics/utils/importMaterialRules.ts`,
  `src/graphics/utils/textureBake.ts`, `src/graphics/utils/mtlReader.ts`, `src/graphics/utils/fbxEmbedded.ts`.
  (Blender Foundation, n.d.; Bourke, n.d.; The Khronos Group, n.d.)

### Shadows, culling and light assignment

- **Cascaded shadow maps** with the practical split scheme and stable, texel-snapped cascades. `chunks/shadows.wgsl`,
  `src/graphics/shadowMath.ts`. (Valient, 2008; Zhang et al., 2006)
- **Normal-offset shadow bias**. `chunks/shadows.wgsl`. (Holbert, 2011)
- **Caustics under refracting solids** (Translucent Shadow): the lit faces drawn from the light with each vertex
  moved to where its refracted light lands, found against the light's own depth map, as caustics mapping does;
  each landed triangle brightened by how much it shrank, the ratio of its areas before and after taken from
  screen-space derivatives. `chunks/translucentShadowCaster.wgsl`. (Shah et al., 2007; Wallace, 2016)
- **Clustered light assignment** with exponential depth slices. `src/graphics/clusters.ts`. (Olsson et al., 2012)
- **Frustum planes** from the view-projection matrix. `src/core/frustum.ts`. (Gribb & Hartmann, 2001)
- **Software occlusion culling** with a conservative depth buffer. `src/graphics/occlusion/occlusionBuffer.ts`.
  (Collin, 2011; Hasselgren et al., 2016; Valient, 2011)
- **Polygon clipping**. `occlusionBuffer.ts`, `src/graphics/areaLightMath.ts`, `chunks/areaLights.wgsl`,
  `src/ai/navSources.ts`. (Sutherland & Hodgman, 1974)

### Global illumination and reflections

- **GI volumes**: probe grids of irradiance with Chebyshev visibility, back-face probe classification, relit when the
  lights change. `chunks/giSample.wgsl`, `giVisibility.wgsl`, `src/graphics/render/gi/`,
  `src/core/scene/nodes/giVolumeNode.ts`. (Gilabert & Stefanov, 2012; Majercik et al., 2019, 2021)
- **Stochastic screen-space reflections**: GGX visible-normal sampling, the DDA march, ray reuse. `ssr.wgsl`,
  `ssrResolve.wgsl`. (Duff et al., 2017; Heitz, 2018; McGuire & Mara, 2014; Roberts, n.d.; Stachowiak, 2015)

### Anti-aliasing, sampling and temporal filtering

- **Temporal antialiasing**: Halton jitter, YCoCg neighbourhood clipping, the reversible tone map, a Catmull-Rom
  history fetch. `taaResolve.wgsl`, `src/graphics/utils/halton.ts`. (Halton, 1960; Jimenez, 2016; Karis, 2014a; Pedersen, 2016; Salvi, 2016)
- **FXAA 3.11**, quality variant. `fxaa.wgsl`. (Lottes, 2011)
- **Contrast-adaptive sharpening (RCAS)** after TAA. `taaSharpen.wgsl`. (Advanced Micro Devices, 2021)
- **Low-discrepancy and blue-ish sampling**: Hammersley points, the R2 sequence, interleaved gradient noise, the Bayer
  matrix, golden-angle spirals. `chunks/importanceSample.wgsl`, `chunks/dither.wgsl`, `dofGather.wgsl` and others.
  (Bayer, 1973; Hammersley & Handscomb, 1964; Jimenez, 2014; Roberts, n.d.; Vogel, 1979)

### Post-processing, tone mapping and exposure

- **Bloom**: the 13-tap downsample, tent upsample and Karis average. `bloomDownsample.wgsl`, `bloomUpsample.wgsl`,
  `bloom.wgsl`, `src/graphics/render/postEffects.ts`. (Jimenez, 2014)
- **Motion blur**: the reconstruction filter with tile max and neighbour max. `motionBlur.wgsl`,
  `motionBlurTileMax.wgsl`, `motionBlurNeighborMax.wgsl`. (McGuire et al., 2012)
- **Depth of field**: thin-lens circle of confusion, gathered on a golden-angle spiral. `dofCoc.wgsl`,
  `dofGather.wgsl`. (Jimenez, 2014; Vogel, 1979)
- **Screen-space lens flare**: ghosts, halo and chromatic dispersion. `lensFlare.wgsl`. (Chapman, 2013)
- **Tone mapping**: the ACES fit, AgX (Filament's fit), Khronos PBR Neutral. `chunks/tonemap.wgsl`, `chunks/grade.wgsl`.
  (Guy & Agopian, n.d.; Khronos Group, 2024; Narkowicz, 2016; Sobotka, 2022)
- **Night vision**: the Purkinje shift and scotopic luminance. `chunks/grade.wgsl`. (International Commission on Illumination, 2010; Jensen et al., 2001; Larson et al., 1997)
- **Auto exposure** from log-average luminance, metered as illuminance. `exposureMeter.wgsl`,
  `src/graphics/render/autoExposure.ts`. (Patry, 2021; Reinhard et al., 2002)

### Sky, atmosphere, fog and clouds

- **Sky atmosphere**: single scattering with a multiple-scattering term. `skyAtmosphere.wgsl`,
  `src/graphics/render/sky.ts`. (Hillaire, 2020; Nishita et al., 1993; O'Neil, 2005)
- **Henyey-Greenstein phase function**. `volumetricFogInject.wgsl`, `volumetricClouds.wgsl`, `fluidVolume.wgsl`.
  (Henyey & Greenstein, 1941)
- **Froxel volumetric fog**. `chunks/volumetricFogCommon.wgsl`, `volumetricFogIntegrate.wgsl`,
  `src/graphics/render/volumetricFog.ts`. (Hillaire, 2015; Wronski, 2014)
- **Exponential height fog** along the view ray. `skyFog.wgsl`. (Quilez, n.d.-a; Wenzel, 2006)
- **Volumetric light shafts** marched through the shadow map. `volumetricGodRays.wgsl`. (Tóth & Umenhoffer, 2009)
- **Volumetric clouds**: energy-conserving integration, the powder term, multiple-scattering octaves, Bayer-subset
  reprojection. `volumetricClouds.wgsl`, `cloudTemporalResolve.wgsl`, `src/graphics/render/clouds.ts`. (Hillaire, 2016; Schneider, 2015; Wrenninge et al., 2013)
- **Fluid volumes**: tricubic B-spline sampling from trilinear taps, Beer-powder. `fluidVolume.wgsl`. (Schneider, 2015; Sigg & Hadwiger, 2005)

### Water

- **Ocean waves**: afl_ext's sharp-crested wave sum (see [Adapted code](#adapted-code)), sized by wind-wave spectra,
  with slopes measured from sun glitter. `src/physics/water/waves.ts`, `water.wgsl`. (afl_ext, 2017; Bretschneider, 1957; Cox & Munk, 1954; Pierson & Moskowitz, 1964; Sverdrup & Munk, 1947)
- **Water shading** and the far-field BRDF. `water.wgsl`. (Bruneton et al., 2010; Finch, 2004)
- **Ocean level of detail**: a continuous distance-dependent quadtree. `src/water/oceanLod.ts`. (Strugar, 2009)
- **Flow-map advection**. `water.wgsl`. (Vlachos, 2010)
- **Wave translucency**. `water.wgsl`. (Barré-Brisebois & Bouchard, 2011)
- **Detail normals** from a Phillips spectrum by inverse FFT. `src/water/waterTextures.ts`. (Box & Muller, 1958; Cooley & Tukey, 1965; Phillips, 1958; Tessendorf, 2001)
- **Shallow-water flow** for rivers, with Manning bed friction. `src/water/bake/shallowWater.ts`,
  `src/water/localFlow.ts`. (Chentanez & Müller, 2010; Jarrett, 1984; Manning, 1891)
- **Surf** heights by Green's law. `src/physics/water/surf.ts`. (Green, 1838)

### Terrain, foliage, wind, weather and particles

- **Wind field** with vortices. `src/core/wind/windField.ts`, `chunks/windField.wgsl`. (Rockenbeck, 2021)
- **Foliage vertex wind**. `chunks/foliageWind.wgsl`. (Sousa, 2008)
- **Octahedral impostors** for distant foliage. `src/terrain/octahedralImpostor.ts`, `src/terrain/octahedralBake.ts`.
  (Brucks, 2018)
- **Texture anti-tiling** on the landscape. `chunks/terrainStack.wgsl`. (Quilez, 2015)
- **Droplet hydraulic erosion** (sculpt brush). `src/terrain/sculpt.ts`. (Beyer, 2015)
- **Uniform random rotations** for foliage instances. `src/terrain/foliage.ts`. (Shoemake, 1992)
- **Rain**: wet surfaces, drops and splashes. `src/particles/precipitation.ts`. (Lagarde, 2013a, 2013b; Tatarchuk, 2006a)
- **Curl noise** for particle motion. `chunks/particleSimCore.wgsl`. (Bridson et al., 2007)
- **PCG hash**. `chunks/particleCommon.wgsl`, `src/core/math.ts`. (Jarzynski & Olano, 2020)
- **Bitonic sort** of particles on the GPU. `chunks/particleSortCore.wgsl`. (Batcher, 1968)
- **Six-way lit smoke sprites**. `spriteLit.wgsl`, `src/particles/sixWaySprites.ts`. (Muller, 2023)
- **Geometrical mipmapping** of landscape chunks. `src/terrain/terrain.ts`. (de Boer, 2000)
- **Decals** projected through a box. `chunks/decal.wgsl`. (Persson, 2011)

### Geometry and math

- **Ray-triangle intersection**. `src/core/math.ts`, `src/physics/pal/cannon/heightfieldCollision.ts`. (Möller & Trumbore, 1997)
- **Closest-point and overlap queries**, separating axes. `src/core/math.ts`, `src/physics/triggerOverlaps.ts`,
  `src/physics/pal/cannon/convexSat.ts`. (Ericson, 2005; Gottschalk et al., 1996)
- **Segment clipping**. `src/core/math.ts`. (Cyrus & Beck, 1978)
- **Convex hulls**: Andrew's monotone chain in 2D, quickhull in 3D. `src/core/math.ts`, `src/physics/convexHull.ts`.
  (Andrew, 1979; Barber et al., 1996)
- **Bounding volume hierarchy** with the slab test. `src/core/bvh.ts`. (Kay & Kajiya, 1986)
- **Gradient noise** with a quintic fade and analytic derivatives. `src/core/math.ts`, `chunks/windField.wgsl`.
  (Perlin, 1985, 2002; Quilez, n.d.-b)
- **Monotone cubic curves** and centripetal Catmull-Rom splines. `src/core/math.ts`, `src/sequencer/types.ts`.
  (Barry & Goldman, 1988; Catmull & Rom, 1974; Fritsch & Carlson, 1980; Yuksel et al., 2011)
- **Critically damped smoothing**. `src/core/math.ts`. (Lowe, 2004)
- **Fast Fourier transform**. `src/core/math.ts`. (Cooley & Tukey, 1965)
- **Hash without sine**: see [Adapted code](#adapted-code). (Hoskins, 2014)

### Physics

- **Ragdoll mass distribution**. `src/physics/ragdollProfile.ts`. (Winter, 2009)
- **Joint drives** as implicit spring-dampers. `src/physics/pal/drive/driveSolver.ts`. (Tan et al., 2011)
- **Fixed-step simulation** with interpolated presentation. `src/physics/executor/workerExecutor.ts`. (Fiedler, 2004)

### Animation

- **2D blend spaces** by gradient band interpolation. `src/animation/animationField.ts`. (Johansen, 2009)
- **Inverse kinematics** in the Creator's pose tools (FABRIK). `applications/creator/src/motion/poseDrag.ts`.
  (Aristidou & Lasenby, 2011)

### AI

- **Path search** (A*). `src/ai/navSearch.ts`, `src/ai/navGraph2D.ts`. (Hart et al., 1968)
- **Steering behaviours**: seek, flee, arrive, pursue, wander, separation, alignment, cohesion, obstacle avoidance.
  `src/core/control/steering.ts`. (Reynolds, 1987, 1999)
- **Navigation, goals, fuzzy logic and perception** through Yuka, which follows Buckland's designs. `src/ai/`.
  (Buckland, 2005)

### Creator: world generation

- **Thermal erosion**, **droplet hydraulic erosion** and **virtual-pipe erosion**.
  `applications/creator/src/world/erosion.ts`. (Beyer, 2015; Mei et al., 2007; Musgrave et al., 1989)
- **Fluvial erosion** by the stream power law. `applications/creator/src/world/fluvial.ts`. (Braun & Willett, 2013; Cordonnier et al., 2016; Flint, 1974; Schott et al., 2023)
- **Depression filling** (priority flood). `applications/creator/src/world/lakes.ts`. (Barnes et al., 2014)
- **Distance transforms**. `applications/creator/src/world/edt.ts`. (Felzenszwalb & Huttenlocher, 2012)
- **Erosion filter and Phacelle noise**: see [Adapted code](#adapted-code-1). (Johansen, 2026a, 2026b; Mitchell, 2026)

### Creator: effects

- **Smoke and fire**: stable fluids (US patent 6,266,071 expired in 2018), vorticity confinement, MacCormack advection, blackbody fire colour.
  `applications/creator/src/fx/`. (Fedkiw et al., 2001; International Commission on Illumination, 2004; Nguyen et al., 2002; Selle et al., 2008; Stam, 1999; Wyman et al., 2013)
- **Particle liquids**: viscoelastic SPH with a spatial hash. `applications/creator/src/fx/liquidCpu.ts`. (Clavet et al., 2005; Teschner et al., 2003)
- **Advected textures** and flame flicker frequency. `applications/creator/src/fx/realism.ts`,
  `applications/creator/src/fx/fxUnits.ts`. (Cetegen & Ahmed, 1993; Neyret, 2003)

### Creator: surfaces and foliage

- **Stochastic texturing** with histogram-preserving blending. `applications/creator/src/app/floor/floorSynth.ts`.
  (Heitz & Neyret, 2018)
- **Wet surfaces**. `applications/creator/src/app/floor/floorComposite.ts`. (Lagarde, 2013a, 2013b)
- **Trees** by Weber and Penn's parameters, meshed along parallel-transport frames. `applications/creator/src/foliage/tree/skeleton.ts`,
  `applications/creator/src/foliage/tree/treeMesh.ts`. (Greenheck, 2026; Hanson & Ma, 1995; Weber & Penn, 1995)
- **Grass blades**. `applications/creator/src/foliage/grass.ts`. (Wohllaib, 2021)
- **Mesh simplification** by quadric error metrics. `applications/app-kit/src/geometry/simplify.ts`. (Garland & Heckbert, 1997)

### Creator: motion from video

- **Key-pose animation**. `applications/creator/src/motion/motionDoc.ts`. (Rosen, 2014)
- **Camera calibration** from vanishing points, refined by Levenberg-Marquardt.
  `applications/creator/src/motion/reference/calibrate.ts`. (Caprile & Torre, 1990; Levenberg, 1944; Marquardt, 1963)
- **Point tracking**: pyramidal Lucas-Kanade with a forward-backward check.
  `applications/creator/src/motion/reference/cv/lk.ts`. (Bouguet, 2000; Kalal et al., 2010; Lucas & Kanade, 1981)
- **Silhouette skeletons**, key postures, curve simplification and thresholding.
  `applications/creator/src/motion/reference/cv/`. (Douglas & Peucker, 1973; Fujiyoshi & Lipton, 1998; Lim & Thalmann, 2001; Otsu, 1979; Ramer, 1972)
- **Sphere tracing** for the effect gizmos. `applications/creator/src/fx/ui/FxGizmos.tsx`. (Hart, 1996)

### Engine architecture

- **Shader permutations** compiled from one source with constants. `src/graphics/shaderOptimizer/index.ts`.
  (Pettineo, 2021)

---

## References

Advanced Micro Devices. (2021). *AMD FidelityFX Super Resolution 1 (FSR 1)* [Computer software]. GPUOpen. https://gpuopen.com/fidelityfx-superresolution/

afl_ext. (2017). *Very fast procedural ocean* [Shader]. Shadertoy. https://www.shadertoy.com/view/MdXyzX

Andrew, A. M. (1979). Another efficient algorithm for convex hulls in two dimensions. *Information Processing Letters, 9*(5), 216–219. https://doi.org/10.1016/0020-0190(79)90072-3

Aristidou, A., & Lasenby, J. (2011). FABRIK: A fast, iterative solver for the inverse kinematics problem. *Graphical Models, 73*(5), 243–260. https://doi.org/10.1016/j.gmod.2011.05.003

Barber, C. B., Dobkin, D. P., & Huhdanpaa, H. (1996). The quickhull algorithm for convex hulls. *ACM Transactions on Mathematical Software, 22*(4), 469–483. https://doi.org/10.1145/235815.235821

Barnes, R., Lehman, C., & Mulla, D. (2014). Priority-flood: An optimal depression-filling and watershed-labeling algorithm for digital elevation models. *Computers & Geosciences, 62*, 117–127. https://doi.org/10.1016/j.cageo.2013.04.024

Barré-Brisebois, C., & Bouchard, M. (2011). *Approximating translucency for a fast, cheap and convincing subsurface scattering look* [Conference session]. Game Developers Conference 2011, San Francisco, CA, United States.

Barry, P. J., & Goldman, R. N. (1988). A recursive evaluation algorithm for a class of Catmull-Rom splines. *ACM SIGGRAPH Computer Graphics, 22*(4), 199–204. https://doi.org/10.1145/378456.378511

Batcher, K. E. (1968). Sorting networks and their applications. In *Proceedings of the April 30–May 2, 1968, Spring Joint Computer Conference* (pp. 307–314). ACM. https://doi.org/10.1145/1468075.1468121

Bayer, B. (1973). An optimum method for two-level rendition of continuous-tone pictures. In *IEEE International Conference on Communications* (Vol. 1, pp. 11–15).

Belcour, L., & Barla, P. (2017). A practical extension to microfacet theory for the modeling of varying iridescence. *ACM Transactions on Graphics, 36*(4), Article 65. https://doi.org/10.1145/3072959.3073620

Beyer, H. T. (2015). *Implementation of a method for hydraulic erosion* [Bachelor's thesis, Technische Universität München].

Blender Foundation. (n.d.). *Blender's FBX importer (io_scene_fbx) and Wavefront OBJ importer* [Computer software; conventions only]. https://projects.blender.org/blender/blender

Blinn, J. F. (1977). Models of light reflection for computer synthesized pictures. *ACM SIGGRAPH Computer Graphics, 11*(2), 192–198. https://doi.org/10.1145/965141.563893

Bouguet, J.-Y. (2000). *Pyramidal implementation of the Lucas Kanade feature tracker: Description of the algorithm*. Intel Corporation, Microprocessor Research Labs.

Bourke, P. (n.d.). *MTL material format (Lightwave, OBJ)*. https://paulbourke.net/dataformats/mtl/

Box, G. E. P., & Muller, M. E. (1958). A note on the generation of random normal deviates. *The Annals of Mathematical Statistics, 29*(2), 610–611. https://doi.org/10.1214/aoms/1177706645

Braun, J., & Willett, S. D. (2013). A very efficient O(n), implicit and parallel method to solve the stream power equation governing fluvial incision and landscape evolution. *Geomorphology, 180–181*, 170–179. https://doi.org/10.1016/j.geomorph.2012.10.008

Bretschneider, C. L. (1957). Revisions in wave forecasting: Deep and shallow water. *Coastal Engineering Proceedings, 1*(6), 3. https://doi.org/10.9753/icce.v6.3

Bridson, R., Hourihan, J., & Nordenstam, M. (2007). Curl-noise for procedural fluid flow. *ACM Transactions on Graphics, 26*(3), Article 46. https://doi.org/10.1145/1276377.1276435

Brucks, R. (2018). *Octahedral impostors*. Shaderbits. https://shaderbits.com/blog/octahedral-impostors

Bruneton, E., Neyret, F., & Holzschuch, N. (2010). Real-time realistic ocean lighting using seamless transitions from geometry to BRDF. *Computer Graphics Forum, 29*(2), 487–496. https://doi.org/10.1111/j.1467-8659.2009.01618.x

Buckland, M. (2005). *Programming game AI by example*. Wordware.

Burley, B. (2012). *Physically-based shading at Disney* [Conference session]. SIGGRAPH 2012 Course: Practical Physically Based Shading in Film and Game Production, Los Angeles, CA, United States. https://blog.selfshadow.com/publications/s2012-shading-course/

Caprile, B., & Torre, V. (1990). Using vanishing points for camera calibration. *International Journal of Computer Vision, 4*(2), 127–139. https://doi.org/10.1007/BF00127813

Castaño, I. (2010, September 9). *Computing alpha mipmaps*. The Witness. http://the-witness.net/news/2010/09/computing-alpha-mipmaps/

Catmull, E., & Rom, R. (1974). A class of local interpolating splines. In R. E. Barnhill & R. F. Riesenfeld (Eds.), *Computer aided geometric design* (pp. 317–326). Academic Press. https://doi.org/10.1016/B978-0-12-079050-0.50020-5

Cetegen, B. M., & Ahmed, T. A. (1993). Experiments on the periodic instability of buoyant plumes and pool fires. *Combustion and Flame, 93*(1–2), 157–184. https://doi.org/10.1016/0010-2180(93)90090-P

Chapman, J. (2013, February 22). *Pseudo lens flare*. John Chapman Graphics. https://john-chapman-graphics.blogspot.com/2013/02/pseudo-lens-flare.html

Chentanez, N., & Müller, M. (2010). Real-time simulation of large bodies of water with small scale details. In M. Otaduy & Z. Popović (Eds.), *Eurographics/ACM SIGGRAPH Symposium on Computer Animation* (pp. 197–206). The Eurographics Association. https://doi.org/10.2312/SCA/SCA10/197-206

Cigolle, Z. H., Donow, S., Evangelakos, D., Mara, M., McGuire, M., & Meyer, Q. (2014). A survey of efficient representations for independent unit vectors. *Journal of Computer Graphics Techniques, 3*(2), 1–30. http://jcgt.org/published/0003/02/01/

Clavet, S., Beaudoin, P., & Poulin, P. (2005). Particle-based viscoelastic fluid simulation. In *Proceedings of the 2005 ACM SIGGRAPH/Eurographics Symposium on Computer Animation* (pp. 219–228). ACM. https://doi.org/10.1145/1073368.1073400

Colbert, M., & Křivánek, J. (2008). GPU-based importance sampling. In H. Nguyen (Ed.), *GPU gems 3* (pp. 459–475). Addison-Wesley. https://developer.nvidia.com/gpugems/gpugems3/part-iii-rendering/chapter-20-gpu-based-importance-sampling

Collin, D. (2011). *Culling the battlefield: Data oriented design in practice* [Conference session]. Game Developers Conference 2011. https://www.slideshare.net/DICEStudio/culling-the-battlefield-data-oriented-design-in-practice

Cook, R. L., & Torrance, K. E. (1982). A reflectance model for computer graphics. *ACM Transactions on Graphics, 1*(1), 7–24. https://doi.org/10.1145/357290.357293

Cooley, J. W., & Tukey, J. W. (1965). An algorithm for the machine calculation of complex Fourier series. *Mathematics of Computation, 19*(90), 297–301. https://doi.org/10.1090/S0025-5718-1965-0178586-1

Cordonnier, G., Braun, J., Cani, M.-P., Benes, B., Galin, É., Peytavie, A., & Guérin, É. (2016). Large scale terrain generation from tectonic uplift and fluvial erosion. *Computer Graphics Forum, 35*(2), 165–175. https://doi.org/10.1111/cgf.12820

Cox, C., & Munk, W. (1954). Measurement of the roughness of the sea surface from photographs of the sun's glitter. *Journal of the Optical Society of America, 44*(11), 838–850. https://doi.org/10.1364/JOSA.44.000838

Cyrus, M., & Beck, J. (1978). Generalized two- and three-dimensional clipping. *Computers & Graphics, 3*(1), 23–28. https://doi.org/10.1016/0097-8493(78)90021-3

de Boer, W. H. (2000). *Fast terrain rendering using geometrical MipMapping*. E-mersion Project. https://www.flipcode.com/archives/article_geomipmaps.pdf

de Vries, J. (n.d.). *Parallax mapping*. LearnOpenGL. https://learnopengl.com/Advanced-Lighting/Parallax-Mapping

Douglas, D. H., & Peucker, T. K. (1973). Algorithms for the reduction of the number of points required to represent a digitized line or its caricature. *Cartographica, 10*(2), 112–122. https://doi.org/10.3138/FM57-6770-U75U-7727

Drobot, M. (2010). Quadtree displacement mapping with height blending. In *GPU Pro* (pp. 117–148). A K Peters/CRC Press. https://doi.org/10.1201/b10648-11

Duff, T., Burgess, J., Christensen, P., Hery, C., Kensler, A., Liani, M., & Villemin, R. (2017). Building an orthonormal basis, revisited. *Journal of Computer Graphics Techniques, 6*(1), 1–8. http://jcgt.org/published/0006/01/01/

Ericson, C. (2005). *Real-time collision detection*. Morgan Kaufmann.

Fdez-Agüera, C. J. (2019). A multiple-scattering microfacet model for real-time image based lighting. *Journal of Computer Graphics Techniques, 8*(1), 45–55. http://jcgt.org/published/0008/01/03/

Fedkiw, R., Stam, J., & Jensen, H. W. (2001). Visual simulation of smoke. In *Proceedings of the 28th Annual Conference on Computer Graphics and Interactive Techniques (SIGGRAPH '01)* (pp. 15–22). ACM. https://doi.org/10.1145/383259.383260

Felzenszwalb, P. F., & Huttenlocher, D. P. (2012). Distance transforms of sampled functions. *Theory of Computing, 8*(19), 415–428. https://doi.org/10.4086/toc.2012.v008a019

Fiedler, G. (2004, June 10). *Fix your timestep!* Gaffer On Games. https://gafferongames.com/post/fix_your_timestep/

Finch, M. (2004). Effective water simulation from physical models. In R. Fernando (Ed.), *GPU gems* (pp. 5–29). Addison-Wesley. https://developer.nvidia.com/gpugems/gpugems/part-i-natural-effects/chapter-1-effective-water-simulation-physical-models

Flint, J. J. (1974). Stream gradient as a function of order, magnitude, and discharge. *Water Resources Research, 10*(5), 969–973. https://doi.org/10.1029/WR010i005p00969

Fritsch, F. N., & Carlson, R. E. (1980). Monotone piecewise cubic interpolation. *SIAM Journal on Numerical Analysis, 17*(2), 238–246. https://doi.org/10.1137/0717021

Fujiyoshi, H., & Lipton, A. J. (1998). Real-time human motion analysis by image skeletonization. In *Proceedings Fourth IEEE Workshop on Applications of Computer Vision (WACV'98)* (pp. 15–21). IEEE Computer Society. https://doi.org/10.1109/ACV.1998.732852

Garland, M., & Heckbert, P. S. (1997). Surface simplification using quadric error metrics. In *Proceedings of the 24th Annual Conference on Computer Graphics and Interactive Techniques (SIGGRAPH '97)* (pp. 209–216). ACM Press. https://doi.org/10.1145/258734.258849

Gilabert, M., & Stefanov, N. (2012). *Deferred radiance transfer volumes: Global illumination in Far Cry 3* [Conference session]. Game Developers Conference 2012. https://gdcvault.com/play/1015326/Deferred-Radiance-Transfer-Volumes-Global

Golus, B. (n.d.). *Anti-aliased alpha test: The esoteric alpha to coverage*. Medium. https://bgolus.medium.com/anti-aliased-alpha-test-the-esoteric-alpha-to-coverage-8b177335ae4f

Gottschalk, S., Lin, M. C., & Manocha, D. (1996). OBBTree: A hierarchical structure for rapid interference detection. In *Proceedings of the 23rd Annual Conference on Computer Graphics and Interactive Techniques (SIGGRAPH '96)* (pp. 171–180). ACM. https://doi.org/10.1145/237170.237244

Green, G. (1838). On the motion of waves in a variable canal of small depth and width. *Transactions of the Cambridge Philosophical Society, 6*, 457–462.

Green, S. (2004). Real-time approximations to subsurface scattering. In R. Fernando (Ed.), *GPU gems: Programming techniques, tips, and tricks for real-time graphics* (Chapter 16). Addison-Wesley.

Greenheck, D. (2026). *EZ-Tree* (Version 1.1.0) [Computer software]. https://github.com/dgreenheck/ez-tree

Gribb, G., & Hartmann, K. (2001). *Fast extraction of viewing frustum planes from the world-view-projection matrix* [Unpublished manuscript].

Guy, R., & Agopian, M. (n.d.). *Physically based rendering in Filament*. Filament. https://google.github.io/filament/Filament.md.html

Halton, J. H. (1960). On the efficiency of certain quasi-random sequences of points in evaluating multi-dimensional integrals. *Numerische Mathematik, 2*(1), 84–90. https://doi.org/10.1007/BF01386213

Hammersley, J. M., & Handscomb, D. C. (1964). *Monte Carlo methods*. Springer Netherlands. https://doi.org/10.1007/978-94-009-5819-7

Hanson, A., & Ma, H. (1995). *Parallel transport approach to curve framing* (Technical Report TR425). Indiana University, Computer Science Department. https://hdl.handle.net/2022/34260

Hart, J. C. (1996). Sphere tracing: A geometric method for the antialiased ray tracing of implicit surfaces. *The Visual Computer, 12*(10), 527–545. https://doi.org/10.1007/s003710050084

Hart, P. E., Nilsson, N. J., & Raphael, B. (1968). A formal basis for the heuristic determination of minimum cost paths. *IEEE Transactions on Systems Science and Cybernetics, 4*(2), 100–107. https://doi.org/10.1109/TSSC.1968.300136

Hasselgren, J., Andersson, M., & Akenine-Möller, T. (2016). Masked software occlusion culling. In U. Assarsson & W. Hunt (Eds.), *Eurographics/ACM SIGGRAPH Symposium on High Performance Graphics* (pp. 23–31). The Eurographics Association. https://doi.org/10.2312/hpg.20161189

Heitz, E. (2014). Understanding the masking-shadowing function in microfacet-based BRDFs. *Journal of Computer Graphics Techniques, 3*(2), 48–107. http://jcgt.org/published/0003/02/03/

Heitz, E. (2018). Sampling the GGX distribution of visible normals. *Journal of Computer Graphics Techniques, 7*(4), 1–13. http://jcgt.org/published/0007/04/01/

Heitz, E., & Neyret, F. (2018). High-performance by-example noise using a histogram-preserving blending operator. *Proceedings of the ACM on Computer Graphics and Interactive Techniques, 1*(2), Article 31. https://doi.org/10.1145/3233304

Heitz, E., Dupuy, J., Hill, S., & Neubelt, D. (2016). Real-time polygonal-light shading with linearly transformed cosines. *ACM Transactions on Graphics, 35*(4), 1–8. https://doi.org/10.1145/2897824.2925895

Helland, T. (2012, September 18). *How to convert temperature (K) to RGB*. Tanner Helland. https://tannerhelland.com/2012/09/18/convert-temperature-rgb-algorithm-code.html

Henyey, L. G., & Greenstein, J. L. (1941). Diffuse radiation in the galaxy. *The Astrophysical Journal, 93*, 70. https://doi.org/10.1086/144246

Hill, S., & Heitz, E. (2016, July 25). *Real-time area lighting: A journey from research to production* [Conference session]. SIGGRAPH 2016 Course: Advances in Real-Time Rendering in Games, Anaheim, CA, United States. https://advances.realtimerendering.com/s2016/

Hillaire, S. (2015, August 10). *Towards unified and physically-based volumetric lighting in Frostbite* [Conference session]. SIGGRAPH 2015 Course: Advances in Real-Time Rendering in Games, Los Angeles, CA, United States. https://advances.realtimerendering.com/s2015/

Hillaire, S. (2016, July 24). *Physically based sky, atmosphere and cloud rendering in Frostbite* [Conference session]. SIGGRAPH 2016 Course: Physically Based Shading in Theory and Practice, Anaheim, CA, United States. https://blog.selfshadow.com/publications/s2016-shading-course/

Hillaire, S. (2020). A scalable and production ready sky and atmosphere rendering technique. *Computer Graphics Forum, 39*(4), 13–22. https://doi.org/10.1111/cgf.14050

Holbert, D. (2011). *Saying "goodbye" to shadow acne* [Poster presentation]. Game Developers Conference 2011.

Hoskins, D. (2014). *Hash without sine* [Shader]. Shadertoy. https://www.shadertoy.com/view/4djSRW

International Commission on Illumination. (2004). *A colour appearance model for colour management systems: CIECAM02* (CIE 159:2004). Commission Internationale de l'Éclairage.

International Commission on Illumination. (2010). *Recommended system for mesopic photometry based on visual performance* (CIE 191:2010).

Jarrett, R. D. (1984). Hydraulics of high-gradient streams. *Journal of Hydraulic Engineering, 110*(11), 1519–1539. https://doi.org/10.1061/(ASCE)0733-9429(1984)110:11(1519)

Jarzynski, M., & Olano, M. (2020). Hash functions for GPU rendering. *Journal of Computer Graphics Techniques, 9*(3), 21–38. http://jcgt.org/published/0009/03/02/

Jensen, H. W., Durand, F., Stark, M. M., Premože, S., Dorsey, J., & Shirley, P. (2001). A physically-based night sky model. In *Proceedings of the 28th Annual Conference on Computer Graphics and Interactive Techniques (SIGGRAPH '01)* (pp. 399–408). Association for Computing Machinery. https://doi.org/10.1145/383259.383306

Jimenez, J. (2014, August 11). *Next generation post processing in Call of Duty: Advanced Warfare* [Conference session]. SIGGRAPH 2014 Course: Advances in Real-Time Rendering in 3D Graphics and Games, Vancouver, BC, Canada. https://advances.realtimerendering.com/s2014/

Jimenez, J. (2016, July 25). *Filmic SMAA: Sharp morphological and temporal antialiasing* [Conference session]. SIGGRAPH 2016 Course: Advances in Real-Time Rendering in Games, Anaheim, CA, United States. https://advances.realtimerendering.com/s2016/

Johansen, R. S. (2009). *Automated semi-procedural animation for character locomotion* [Master's thesis, Aarhus University]. https://runevision.com/thesis/

Johansen, R. S. (2026a, March 30). *Fast and gorgeous erosion filter*. runevision. https://blog.runevision.com/2026/03/fast-and-gorgeous-erosion-filter.html

Johansen, R. S. (2026b, January 22). *Phacelle – Cheap directional noise*. runevision. https://blog.runevision.com/2026/01/phacelle-cheap-directional-noise.html

Kajiya, J. T., & Kay, T. L. (1989). Rendering fur with three dimensional textures. *ACM SIGGRAPH Computer Graphics, 23*(3), 271–280. https://doi.org/10.1145/74334.74361

Kalal, Z., Mikolajczyk, K., & Matas, J. (2010). Forward-backward error: Automatic detection of tracking failures. In *2010 20th International Conference on Pattern Recognition* (pp. 2756–2759). IEEE. https://doi.org/10.1109/ICPR.2010.675

Kaplanyan, A. S., Hill, S., Patney, A., & Lefohn, A. (2016). Filtering distributions of normals for shading antialiasing. In U. Assarsson & W. Hunt (Eds.), *Eurographics/ACM SIGGRAPH Symposium on High Performance Graphics* (pp. 151–162). The Eurographics Association. https://doi.org/10.2312/hpg.20161201

Karis, B. (2013). *Real shading in Unreal Engine 4* [Conference session]. SIGGRAPH 2013 Course: Physically Based Shading in Theory and Practice, Anaheim, CA, United States. https://blog.selfshadow.com/publications/s2013-shading-course/

Karis, B. (2014a, August 11). *High-quality temporal supersampling* [Conference session]. SIGGRAPH 2014 Course: Advances in Real-Time Rendering in 3D Graphics and Games, Vancouver, BC, Canada. https://advances.realtimerendering.com/s2014/

Karis, B. (2014b, September 10). *Physically based shading on mobile*. Unreal Engine. https://www.unrealengine.com/en-US/blog/physically-based-shading-on-mobile

Kay, T. L., & Kajiya, J. T. (1986). Ray tracing complex scenes. *ACM SIGGRAPH Computer Graphics, 20*(4), 269–278. https://doi.org/10.1145/15886.15916

Kelemen, C., & Szirmay-Kalos, L. (2001). A microfacet based coupled specular-matte BRDF model with importance sampling. In *Eurographics 2001 Short Presentations*. Eurographics Association.

The Khronos Group. (n.d.). *glTF 2.0, and its KHR_materials_transmission, KHR_materials_volume, KHR_materials_dispersion, KHR_materials_ior, KHR_materials_specular, KHR_materials_unlit and KHR_materials_pbrSpecularGlossiness extensions (with the latter's spec/gloss to metal/rough conversion example)* [Specifications]. GitHub. https://github.com/KhronosGroup/glTF

The Khronos Group. (2024). *Khronos PBR Neutral tone mapper* [Computer software]. GitHub. https://github.com/KhronosGroup/ToneMapping/tree/main/PBR_Neutral

Kulla, C., & Conty, A. (2017). *Revisiting physically based shading at Imageworks* [Conference session]. SIGGRAPH 2017 Course: Physically Based Shading in Theory and Practice, Los Angeles, CA, United States. https://blog.selfshadow.com/publications/s2017-shading-course/

Lagarde, S. (2013a, March 19). *Water drop 3a – Physically based wet surfaces*. Sébastien Lagarde. https://seblagarde.wordpress.com/2013/03/19/water-drop-3a-physically-based-wet-surfaces/

Lagarde, S. (2013b, April 14). *Water drop 3b – Physically based wet surfaces*. Sébastien Lagarde. https://seblagarde.wordpress.com/2013/04/14/water-drop-3b-physically-based-wet-surfaces/

Lagarde, S., & de Rousiers, C. (2014). *Moving Frostbite to physically based rendering 3.0* [Course notes]. SIGGRAPH 2014 Course: Physically Based Shading in Theory and Practice, Vancouver, BC, Canada. https://blog.selfshadow.com/publications/s2014-shading-course/

Lagarde, S., & Zanuttini, A. (2012). Local image-based lighting with parallax-corrected cubemaps. In *ACM SIGGRAPH 2012 Talks* (Article 36). Association for Computing Machinery. https://doi.org/10.1145/2343045.2343094

Lake, A., Marshall, C., Harris, M., & Blackstein, M. (2000). Stylized rendering techniques for scalable real-time 3D animation. In *Proceedings of the 1st International Symposium on Non-Photorealistic Animation and Rendering (NPAR '00)* (pp. 13–20). Association for Computing Machinery. https://doi.org/10.1145/340916.340918

Larson, G. W., Rushmeier, H., & Piatko, C. (1997). A visibility matching tone reproduction operator for high dynamic range scenes. *IEEE Transactions on Visualization and Computer Graphics, 3*(4), 291–306. https://doi.org/10.1109/2945.646233

Lengyel, E. (2004, March 15). *Computing tangent space basis vectors for an arbitrary mesh*. Terathon Software. https://terathon.com/code/tangent.html

Levenberg, K. (1944). A method for the solution of certain non-linear problems in least squares. *Quarterly of Applied Mathematics, 2*(2), 164–168. https://doi.org/10.1090/qam/10666

Lim, I. S., & Thalmann, D. (2001). Key-posture extraction out of human motion data. In *2001 Conference Proceedings of the 23rd Annual International Conference of the IEEE Engineering in Medicine and Biology Society* (pp. 1167–1169). IEEE. https://doi.org/10.1109/IEMBS.2001.1020399

Lottes, T. (2011). *FXAA* [White paper]. NVIDIA. https://developer.download.nvidia.com/assets/gamedev/files/sdk/11/FXAA_WhitePaper.pdf

Lowe, T. (2004). Critically damped ease-in/ease-out smoothing. In A. Kirmse (Ed.), *Game programming gems 4* (pp. 95–101). Charles River Media.

Lucas, B. D., & Kanade, T. (1981). An iterative image registration technique with an application to stereo vision. In *Proceedings of the 7th International Joint Conference on Artificial Intelligence (IJCAI-81)* (Vol. 2, pp. 674–679). International Joint Conferences on Artificial Intelligence.

Majercik, Z., Guertin, J.-P., Nowrouzezahrai, D., & McGuire, M. (2019). Dynamic diffuse global illumination with ray-traced irradiance fields. *Journal of Computer Graphics Techniques, 8*(2), 1–30. http://jcgt.org/published/0008/02/01/

Majercik, Z., Marrs, A., Spjut, J., & McGuire, M. (2021). Scaling probe-based real-time dynamic global illumination for production. *Journal of Computer Graphics Techniques, 10*(2), 1–29. http://jcgt.org/published/0010/02/01/

Manning, R. (1891). On the flow of water in open channels and pipes. *Transactions of the Institution of Civil Engineers of Ireland, 20*, 161–207.

Marquardt, D. W. (1963). An algorithm for least-squares estimation of nonlinear parameters. *Journal of the Society for Industrial and Applied Mathematics, 11*(2), 431–441. https://doi.org/10.1137/0111030

McGuire, M., & Mara, M. (2014). Efficient GPU screen-space ray tracing. *Journal of Computer Graphics Techniques, 3*(4), 73–85. http://jcgt.org/published/0003/04/04/

McGuire, M., Hennessy, P., Bukowski, M., & Osman, B. (2012). A reconstruction filter for plausible motion blur. In *Proceedings of the ACM SIGGRAPH Symposium on Interactive 3D Graphics and Games (I3D '12)* (pp. 135–142). Association for Computing Machinery. https://doi.org/10.1145/2159616.2159639

Mei, X., Decaudin, P., & Hu, B.-G. (2007). Fast hydraulic erosion simulation and visualization on GPU. In *15th Pacific Conference on Computer Graphics and Applications (PG'07)* (pp. 47–56). IEEE. https://doi.org/10.1109/PG.2007.15

Mitchell, J., McTaggart, G., & Green, C. (2006). Shading in Valve's Source engine. In *ACM SIGGRAPH 2006 Courses* (pp. 129–142). Association for Computing Machinery. https://doi.org/10.1145/1185657.1185832

Mitchell, L. (2026). *AdvancedTerrainErosion* [Computer software]. GitHub. https://github.com/lpmitchell/AdvancedTerrainErosion

Möller, T., & Trumbore, B. (1997). Fast, minimum storage ray-triangle intersection. *Journal of Graphics Tools, 2*(1), 21–28. https://doi.org/10.1080/10867651.1997.10487468

Muller, M. (2023, January 20). *Realistic smoke lighting with 6-way lighting in VFX Graph*. Unity Blog. https://unity.com/blog/engine-platform/realistic-smoke-with-6-way-lighting-in-vfx-graph

Musgrave, F. K., Kolb, C. E., & Mace, R. S. (1989). The synthesis and rendering of eroded fractal terrains. *ACM SIGGRAPH Computer Graphics, 23*(3), 41–50. https://doi.org/10.1145/74334.74337

Narkowicz, K. (2016, January 6). *ACES filmic tone mapping curve*. Krzysztof Narkowicz. https://knarkowicz.wordpress.com/2016/01/06/aces-filmic-tone-mapping-curve/

Neubelt, D., & Pettineo, M. (2013). *Crafting a next-gen material pipeline for The Order: 1886* [Conference session]. SIGGRAPH 2013 Course: Physically Based Shading in Theory and Practice, Anaheim, CA, United States. https://blog.selfshadow.com/publications/s2013-shading-course/

Neyret, F. (2003). Advected textures. In D. Breen & M. Lin (Eds.), *Symposium on Computer Animation* (pp. 147–153). The Eurographics Association. https://doi.org/10.2312/SCA03/147-153

Nguyen, D. Q., Fedkiw, R., & Jensen, H. W. (2002). Physically based modeling and animation of fire. *ACM Transactions on Graphics, 21*(3), 721–728. https://doi.org/10.1145/566654.566643

Nishita, T., Sirai, T., Tadamura, K., & Nakamae, E. (1993). Display of the earth taking into account atmospheric scattering. In *Proceedings of the 20th Annual Conference on Computer Graphics and Interactive Techniques (SIGGRAPH '93)* (pp. 175–182). Association for Computing Machinery. https://doi.org/10.1145/166117.166140

O'Neil, S. (2005). Accurate atmospheric scattering. In M. Pharr (Ed.), *GPU gems 2: Programming techniques for high-performance graphics and general-purpose computation* (Chapter 16). Addison-Wesley. https://developer.nvidia.com/gpugems/gpugems2/part-ii-shading-lighting-and-shadows/chapter-16-accurate-atmospheric-scattering

Oliveira, M. M., & Policarpo, F. (2005). *An efficient representation for surface details* (Technical Report RP-351). Universidade Federal do Rio Grande do Sul. https://www.inf.ufrgs.br/~oliveira/RTM.html

Olsson, O., Billeter, M., & Assarsson, U. (2012). Clustered deferred and forward shading. In *Eurographics/ACM SIGGRAPH Symposium on High Performance Graphics (HPG '12)* (pp. 87–96). The Eurographics Association. https://doi.org/10.2312/EGGH/HPG12/087-096

Otsu, N. (1979). A threshold selection method from gray-level histograms. *IEEE Transactions on Systems, Man, and Cybernetics, 9*(1), 62–66. https://doi.org/10.1109/TSMC.1979.4310076

Patry, J. (2021, August 11). *Real-time samurai cinema: Lighting, atmosphere, and tone mapping in Ghost of Tsushima* [Conference session]. SIGGRAPH 2021 Course: Advances in Real-Time Rendering in Games, virtual conference. https://advances.realtimerendering.com/s2021/

Pedersen, L. J. F. (2016). *Temporal reprojection anti-aliasing in INSIDE* [Conference session]. Game Developers Conference 2016. https://github.com/playdeadgames/temporal

Perlin, K. (1985). An image synthesizer. *ACM SIGGRAPH Computer Graphics, 19*(3), 287–296. https://doi.org/10.1145/325165.325247

Perlin, K. (2002). Improving noise. *ACM Transactions on Graphics, 21*(3), 681–682. https://doi.org/10.1145/566654.566636

Persson, E. (2011). Volume decals. In *GPU Pro 2* (pp. 133–138). A K Peters/CRC Press. https://doi.org/10.1201/b11325-13

Pettineo, M. (2021, October 11). *The shader permutation problem – Part 2: How do we fix it?* The Danger Zone. https://therealmjp.github.io/posts/shader-permutations-part2/

Phillips, O. M. (1958). The equilibrium range in the spectrum of wind-generated waves. *Journal of Fluid Mechanics, 4*(4), 426–434. https://doi.org/10.1017/S0022112058000550

Phong, B. T. (1975). Illumination for computer generated pictures. *Communications of the ACM, 18*(6), 311–317. https://doi.org/10.1145/360825.360839

Pierson, W. J., Jr., & Moskowitz, L. (1964). A proposed spectral form for fully developed wind seas based on the similarity theory of S. A. Kitaigorodskii. *Journal of Geophysical Research, 69*(24), 5181–5190. https://doi.org/10.1029/JZ069i024p05181

Quilez, I. (n.d.-a). *Better fog*. Inigo Quilez. https://iquilezles.org/articles/fog/

Quilez, I. (n.d.-b). *Gradient noise derivatives*. Inigo Quilez. https://iquilezles.org/articles/gradientnoise/

Quilez, I. (2015). *Texture repetition*. Inigo Quilez. https://iquilezles.org/articles/texturerepetition/

Ramamoorthi, R., & Hanrahan, P. (2001). An efficient representation for irradiance environment maps. In *Proceedings of the 28th Annual Conference on Computer Graphics and Interactive Techniques (SIGGRAPH '01)* (pp. 497–500). Association for Computing Machinery. https://doi.org/10.1145/383259.383317

Ramer, U. (1972). An iterative procedure for the polygonal approximation of plane curves. *Computer Graphics and Image Processing, 1*(3), 244–256. https://doi.org/10.1016/S0146-664X(72)80017-0

Reinhard, E., Stark, M., Shirley, P., & Ferwerda, J. (2002). Photographic tone reproduction for digital images. *ACM Transactions on Graphics, 21*(3), 267–276. https://doi.org/10.1145/566654.566575

Reynolds, C. W. (1987). Flocks, herds and schools: A distributed behavioral model. *ACM SIGGRAPH Computer Graphics, 21*(4), 25–34. https://doi.org/10.1145/37402.37406

Reynolds, C. W. (1999). Steering behaviors for autonomous characters. In *Proceedings of the Game Developers Conference 1999* (pp. 763–782). Miller Freeman Game Group. https://www.red3d.com/cwr/papers/1999/gdc99steer.html

Roberts, M. (n.d.). *The unreasonable effectiveness of quasirandom sequences*. Extreme Learning. https://extremelearning.com.au/unreasonable-effectiveness-of-quasirandom-sequences/

Rockenbeck, B. (2021). *Blowing from the west: Simulating wind in Ghost of Tsushima* [Conference session]. Game Developers Conference 2021. https://gdcvault.com/play/1027350/Blowing-from-the-West-Simulating

Rosen, D. (2014). *Animation bootcamp: An indie approach to procedural animation* [Conference session]. Game Developers Conference 2014, San Francisco, CA, United States. https://gdcvault.com/play/1020049/Animation-Bootcamp-An-Indie-Approach

Russell, J. (2014, March 31). *Horizon occlusion for normal mapped reflections*. Marmoset. https://marmosetco.tumblr.com/post/81245981087

Salvi, M. (2016). *An excursion in temporal supersampling* [Conference session]. Game Developers Conference 2016. https://developer.download.nvidia.com/gameworks/events/GDC2016/msalvi_temporal_supersampling.pdf

Schlick, C. (1994). An inexpensive BRDF model for physically-based rendering. *Computer Graphics Forum, 13*(3), 233–246. https://doi.org/10.1111/1467-8659.1330233

Schneider, A. (2015, August 10). *The real-time volumetric cloudscapes of Horizon: Zero Dawn* [Conference session]. SIGGRAPH 2015 Course: Advances in Real-Time Rendering in Games, Los Angeles, CA, United States. https://advances.realtimerendering.com/s2015/

Schott, H., Paris, A., Fournier, L., Guérin, E., & Galin, E. (2023). Large-scale terrain authoring through interactive erosion simulation. *ACM Transactions on Graphics, 42*(5), Article 162. https://doi.org/10.1145/3592787

Schüler, C. (2013, January 20). *Followup: Normal mapping without precomputed tangents*. The Tenth Planet. http://www.thetenthplanet.de/archives/1180

Selle, A., Fedkiw, R., Kim, B., Liu, Y., & Rossignac, J. (2008). An unconditionally stable MacCormack method. *Journal of Scientific Computing, 35*(2–3), 350–371. https://doi.org/10.1007/s10915-007-9166-4

Shah, M. A., Konttinen, J., & Pattanaik, S. (2007). Caustics mapping: An image-space technique for real-time caustics. *IEEE Transactions on Visualization and Computer Graphics, 13*(2), 272–280. https://doi.org/10.1109/TVCG.2007.32

Shoemake, K. (1992). Uniform random rotations. In D. Kirk (Ed.), *Graphics gems III* (pp. 124–132). Academic Press. https://doi.org/10.1016/B978-0-08-050755-2.50036-1

Sigg, C., & Hadwiger, M. (2005). Fast third-order texture filtering. In M. Pharr (Ed.), *GPU gems 2: Programming techniques for high-performance graphics and general-purpose computation* (Chapter 20). Addison-Wesley. https://developer.nvidia.com/gpugems/gpugems2/part-iii-high-quality-rendering/chapter-20-fast-third-order-texture-filtering

Sobotka. (2022). *AgX* [Computer software]. GitHub. https://github.com/sobotka/AgX

Sousa, T. (2008). Vegetation procedural animation and shading in Crysis. In H. Nguyen (Ed.), *GPU gems 3* (pp. 373–385). Addison-Wesley.

Stachowiak, T. (2015, August 10). *Stochastic screen-space reflections* [Conference session]. SIGGRAPH 2015 Course: Advances in Real-Time Rendering in Games, Los Angeles, CA, United States. https://advances.realtimerendering.com/s2015/

Stam, J. (1999). Stable fluids. In *Proceedings of the 26th Annual Conference on Computer Graphics and Interactive Techniques (SIGGRAPH '99)* (pp. 121–128). ACM Press. https://doi.org/10.1145/311535.311548

Strugar, F. (2009). Continuous distance-dependent level of detail for rendering heightmaps. *Journal of Graphics, GPU, and Game Tools, 14*(4), 57–74. https://doi.org/10.1080/2151237X.2009.10129287

Sutherland, I. E., & Hodgman, G. W. (1974). Reentrant polygon clipping. *Communications of the ACM, 17*(1), 32–42. https://doi.org/10.1145/360767.360802

Sverdrup, H. U., & Munk, W. H. (1947). *Wind, sea, and swell: Theory of relations for forecasting* (H.O. Pub. No. 601). U.S. Navy Hydrographic Office.

Tan, J., Liu, C. K., & Turk, G. (2011). Stable proportional-derivative controllers. *IEEE Computer Graphics and Applications, 31*(4), 34–44. https://doi.org/10.1109/MCG.2011.30

Tatarchuk, N. (2006a). Artist-directable real-time rain rendering in city environments. In *ACM SIGGRAPH 2006 Courses* (pp. 23–64). ACM. https://doi.org/10.1145/1185657.1185828

Tatarchuk, N. (2006b). Dynamic parallax occlusion mapping with approximate soft shadows. In *Proceedings of the 2006 Symposium on Interactive 3D Graphics and Games (I3D '06)*. Association for Computing Machinery. https://doi.org/10.1145/1111411.1111423

Teschner, M., Heidelberger, B., Müller, M., Pomeranets, D., & Gross, M. (2003). Optimized spatial hashing for collision detection of deformable objects. In T. Ertl (Ed.), *Proceedings of Vision, Modeling, and Visualization 2003* (pp. 47–54). Aka GmbH.

Tessendorf, J. (2001). Simulating ocean water. In *Simulating nature: Realistic and interactive techniques* (SIGGRAPH 2001 Course Notes, Course 47). https://jtessen.people.clemson.edu/reports/papers_files/coursenotes2002.pdf

Toksvig, M. (2005). Mipmapping normal maps. *Journal of Graphics Tools, 10*(3), 65–71. https://doi.org/10.1080/2151237X.2005.10129203

Tokuyoshi, Y., & Kaplanyan, A. S. (2019). Improved geometric specular antialiasing. In *Proceedings of the ACM SIGGRAPH Symposium on Interactive 3D Graphics and Games (I3D '19)* (pp. 1–8). Association for Computing Machinery. https://doi.org/10.1145/3306131.3317026

Tóth, B., & Umenhoffer, T. (2009). Real-time volumetric lighting in participating media. In *Eurographics 2009 – Short Papers* (pp. 57–60). The Eurographics Association. https://doi.org/10.2312/egs.20091048

Trowbridge, T. S., & Reitz, K. P. (1975). Average irregularity representation of a rough surface for ray reflection. *Journal of the Optical Society of America, 65*(5), 531–536. https://doi.org/10.1364/JOSA.65.000531

Valient, M. (2008). Stable rendering of cascaded shadow maps. In W. Engel (Ed.), *ShaderX6: Advanced rendering techniques*. Charles River Media.

Valient, M. (2011). Practical occlusion culling in Killzone 3. In *ACM SIGGRAPH 2011 Talks*. Association for Computing Machinery. https://doi.org/10.1145/2037826.2037891

Vlachos, A. (2010). *Water flow in Portal 2* [Conference session]. Advances in Real-Time Rendering in 3D Graphics and Games, SIGGRAPH 2010, Los Angeles, CA, United States. https://advances.realtimerendering.com/s2010/Vlachos-Waterflow(SIGGRAPH%202010%20Advanced%20RealTime%20Rendering%20Course).pdf

Vogel, H. (1979). A better way to construct the sunflower head. *Mathematical Biosciences, 44*(3–4), 179–189. https://doi.org/10.1016/0025-5564(79)90080-4

Wallace, E. (2016, January 7). *Rendering realtime caustics in WebGL*. Medium. https://medium.com/@evanwallace/rendering-realtime-caustics-in-webgl-2a99a29a0b2c

Walter, B., Marschner, S. R., Li, H., & Torrance, K. E. (2007). Microfacet models for refraction through rough surfaces. In J. Kautz & S. Pattanaik (Eds.), *Rendering Techniques: Eurographics Symposium on Rendering 2007* (pp. 195–206). The Eurographics Association. https://doi.org/10.2312/EGWR/EGSR07/195-206

Weber, J., & Penn, J. (1995). Creation and rendering of realistic trees. In *Proceedings of the 22nd Annual Conference on Computer Graphics and Interactive Techniques (SIGGRAPH '95)* (pp. 119–128). ACM Press. https://doi.org/10.1145/218380.218427

Wenzel, C. (2006). Real-time atmospheric effects in games. In *ACM SIGGRAPH 2006 Courses*. Association for Computing Machinery. https://doi.org/10.1145/1185657.1185831

Winter, D. A. (2009). *Biomechanics and motor control of human movement* (4th ed.). Wiley. https://doi.org/10.1002/9780470549148

Wohllaib, E. (2021). *Procedural grass in Ghost of Tsushima* [Conference session]. Game Developers Conference 2021, Advanced Graphics Summit. https://gdcvault.com/play/1027214/Advanced-Graphics-Summit-Procedural-Grass

Wrenninge, M., Kulla, C., & Lundqvist, V. (2013). Oz: The great and volumetric. In *ACM SIGGRAPH 2013 Talks*. Association for Computing Machinery. https://doi.org/10.1145/2504459.2504518

Wronski, B. (2014, August 11). *Volumetric fog: Unified compute shader-based solution to atmospheric scattering* [Conference session]. SIGGRAPH 2014 Course: Advances in Real-Time Rendering in 3D Graphics and Games, Vancouver, BC, Canada. https://advances.realtimerendering.com/s2014/

Wyman, C., Sloan, P.-P., & Shirley, P. (2013). Simple analytic approximations to the CIE XYZ color matching functions. *Journal of Computer Graphics Techniques, 2*(2), 1–11. http://jcgt.org/published/0002/02/01/

Yuksel, C., Schaefer, S., & Keyser, J. (2011). Parameterization and applications of Catmull–Rom curves. *Computer-Aided Design, 43*(7), 747–755. https://doi.org/10.1016/j.cad.2010.08.008

Zhang, F., Sun, H., Xu, L., & Lun, L. K. (2006). Parallel-split shadow maps for large-scale virtual environments. In *Proceedings of the 2006 ACM International Conference on Virtual Reality Continuum and Its Applications (VRCIA '06)* (pp. 311–318). Association for Computing Machinery. https://doi.org/10.1145/1128923.1128975

---

## Licence texts

### three.js: LTC area-light tables (`src/graphics/ltcTables.ts`)

The linearly transformed cosine fit for the GGX BRDF (Heitz et al., 2016; https://github.com/selfshadow/ltc_code), taken from three.js (`examples/jsm/lights/RectAreaLightUniformsLib.js`, release 0.160.0) by `tools/ltc/importTables.mjs`. The edge integral in `chunks/areaLights.wgsl` follows the same paper and three.js's implementation of it.

```
The MIT License

Copyright © 2010-2023 three.js authors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

### three.js and OpenEXR: the OpenEXR reader (`applications/studio/src/utils/hdri/exr.ts`)

The decompressors of Studio's OpenEXR reader follow three.js's `EXRLoader` (`examples/jsm/loaders/EXRLoader.js`), which is under the MIT licence printed above for three.js (© three.js authors). EXRLoader ports them from the OpenEXR library, which is under the BSD 3-Clause licence:

```
BSD 3-Clause License

Copyright (c) Contributors to the OpenEXR Project.
All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this
   list of conditions and the following disclaimer.

2. Redistributions in binary form must reproduce the above copyright notice,
   this list of conditions and the following disclaimer in the documentation
   and/or other materials provided with the distribution.

3. Neither the name of the copyright holder nor the names of its
   contributors may be used to endorse or promote products derived from
   this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

### afl_ext: ocean waves (`src/physics/water/waves.ts`, `src/graphics/shaders/wgsl/water.wgsl`)

The waves follow afl_ext's "Very fast procedural ocean" (https://www.shadertoy.com/view/MdXyzX): each wave shaped exp(sin(x) − 1), and the point every next wave is read at dragged along the last by its slope. Ported to WGSL and TypeScript, with the set's lengths, heights and speeds taken from the wind.

```
MIT License

Copyright (c) 2017-2024 afl_ext

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

### David Hoskins: hash without sine (`src/core/math.ts` and the WGSL hashes)

The `hash12` family from "Hash without Sine" (https://www.shadertoy.com/view/4djSRW).

```
MIT License

Copyright (c) 2014 David Hoskins

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

### AMD: FidelityFX RCAS (`src/graphics/shaders/wgsl/taaSharpen.wgsl`)

Robust contrast-adaptive sharpening from AMD FidelityFX Super Resolution 1.0 (https://github.com/GPUOpen-Effects/FidelityFX-FSR), reimplemented in WGSL.

```
Copyright (c) 2021 Advanced Micro Devices, Inc. All rights reserved.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT.  IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

### assimpjs (`src/graphics/utils/assimpjs.js`)

The WebAssembly build of assimp (https://github.com/kovacsv/assimpjs).

```
MIT License

Copyright (c) 2021 Viktor Kovacs

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### Open Asset Import Library (inside `assimpjs.js`)

https://github.com/assimp/assimp

```
Open Asset Import Library (assimp)

Copyright (c) 2006-2026, assimp team
All rights reserved.

Redistribution and use of this software in source and binary forms,
with or without modification, are permitted provided that the
following conditions are met:

* Redistributions of source code must retain the above
  copyright notice, this list of conditions and the
  following disclaimer.

* Redistributions in binary form must reproduce the above
  copyright notice, this list of conditions and the
  following disclaimer in the documentation and/or other
  materials provided with the distribution.

* Neither the name of the assimp team, nor the names of its
  contributors may be used to endorse or promote products
  derived from this software without specific prior
  written permission of the assimp team.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS
"AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT
LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR
A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT
OWNER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT
LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY
THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
(INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

### Poly2Tri (part of the Open Asset Import Library)

As reproduced in assimp's licence.

```
Poly2Tri Copyright (c) 2009-2010, Poly2Tri Contributors
http://code.google.com/p/poly2tri/

All rights reserved.
Redistribution and use in source and binary forms, with or without modification,
are permitted provided that the following conditions are met:

* Redistributions of source code must retain the above copyright notice,
  this list of conditions and the following disclaimer.
* Redistributions in binary form must reproduce the above copyright notice,
  this list of conditions and the following disclaimer in the documentation
  and/or other materials provided with the distribution.
* Neither the name of Poly2Tri nor the names of its contributors may be
  used to endorse or promote products derived from this software without specific
  prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS
"AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT
LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR
A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT OWNER OR
CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL,
EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO,
PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR
PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF
LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING
NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

### marked (`applications/app-kit`, the docs viewer)

Studio's and Cleo Creator's docs viewer (Help ▸ Documentation, `applications/app-kit/src/docs/viewer`) lexes the bundled markdown with marked (https://github.com/markedjs/marked) and renders its tokens itself. marked's licence file also carries the original Markdown licence; both are reproduced here.

```
Marked:

Copyright (c) 2018+, MarkedJS (https://github.com/markedjs/)
Copyright (c) 2011-2018, Christopher Jeffrey (https://github.com/chjj/)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.

Markdown:

Copyright © 2004, John Gruber
http://daringfireball.net/
All rights reserved.

Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met:

* Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer.
* Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution.
* Neither the name “Markdown” nor the names of its contributors may be used to endorse or promote products derived from this software without specific prior written permission.

This software is provided by the copyright holders and contributors “as is” and any express or implied warranties, including, but not limited to, the implied warranties of merchantability and fitness for a particular purpose are disclaimed. In no event shall the copyright owner or contributors be liable for any direct, indirect, incidental, special, exemplary, or consequential damages (including, but not limited to, procurement of substitute goods or services; loss of use, data, or profits; or business interruption) however caused and on any theory of liability, whether in contract, strict liability, or tort (including negligence or otherwise) arising in any way out of the use of this software, even if advised of the possibility of such damage.
```

### OpenJPEG (inside `@cornerstonejs/codec-openjpeg`'s WebAssembly)

The copyright in this software is being made available under the 2-clauses BSD License, included below. This software
may be subject to other third party and contributor rights, including patent rights, and no such rights are granted
under this license.

```
Copyright (c) 2002-2014, Universite catholique de Louvain (UCL), Belgium
Copyright (c) 2002-2014, Professor Benoit Macq
Copyright (c) 2003-2014, Antonin Descampe
Copyright (c) 2003-2009, Francois-Olivier Devaux
Copyright (c) 2005, Herve Drolon, FreeImage Team
Copyright (c) 2002-2003, Yannick Verschueren
Copyright (c) 2001-2003, David Janssens
Copyright (c) 2011-2012, Centre National d'Etudes Spatiales (CNES), France
Copyright (c) 2012, CS Systemes d'Information, France

All rights reserved.

Redistribution and use in source and binary forms, with or without modification, are permitted provided that the
following conditions are met:
1. Redistributions of source code must retain the above copyright notice, this list of conditions and the following
   disclaimer.
2. Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following
   disclaimer in the documentation and/or other materials provided with the distribution.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS `AS IS' AND ANY EXPRESS OR IMPLIED WARRANTIES,
INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT OWNER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY,
WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

### CharLS (inside `@cornerstonejs/codec-charls`'s WebAssembly)

```
BSD 3-Clause License

Copyright (c) 2007, Jan de Vaan and Victor Derks
All rights reserved.

Redistribution and use in source and binary forms, with or without modification, are permitted provided that the
following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this list of conditions and the following
   disclaimer.

2. Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following
   disclaimer in the documentation and/or other materials provided with the distribution.

3. Neither the name of the copyright holder nor the names of its contributors may be used to endorse or promote
   products derived from this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES,
INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY,
WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

### Mozilla Public License 2.0: the erosion filter (`applications/creator/src/world/erosionFilter.ts`, `applications/creator/src/world/shaders/erosionFilterCommon.wgsl`)

Advanced Terrain Erosion Filter and Phacelle Noise, copyright (c) 2025 Rune Skovbo Johansen
(https://blog.runevision.com/2026/03/fast-and-gorgeous-erosion-filter.html), ported from Luke Mitchell's C# port
(https://github.com/lpmitchell/AdvancedTerrainErosion). Both files carry this notice, and their source is in this
repository:

```
This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the
MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
```

mediabunny (Studio and Creator) and web-ifc (Studio) are MPL-2.0 too, used unmodified; their licences travel with the packages.

### Apache License 2.0: Filament and Khronos PBR Neutral (`chunks/grade.wgsl`, `chunks/pbrLighting.wgsl`, `chunks/octNormal.wgsl`, `chunks/modelVarying.wgsl`)

Formulas and constants adapted from Filament (https://github.com/google/filament; Copyright (C) 2015 The Android
Open Source Project) and the Khronos PBR Neutral tone mapper (https://github.com/KhronosGroup/ToneMapping; The
Khronos Group Inc.), both distributed under the Apache License 2.0. Changes: rewritten in WGSL inside Cleo's own
shaders. The Apache-2.0 packages of sections 1 to 5 carry this same licence in their own folders.

```
                                 Apache License
                           Version 2.0, January 2004
                        http://www.apache.org/licenses/

   TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION

   1. Definitions.

      "License" shall mean the terms and conditions for use, reproduction,
      and distribution as defined by Sections 1 through 9 of this document.

      "Licensor" shall mean the copyright owner or entity authorized by
      the copyright owner that is granting the License.

      "Legal Entity" shall mean the union of the acting entity and all
      other entities that control, are controlled by, or are under common
      control with that entity. For the purposes of this definition,
      "control" means (i) the power, direct or indirect, to cause the
      direction or management of such entity, whether by contract or
      otherwise, or (ii) ownership of fifty percent (50%) or more of the
      outstanding shares, or (iii) beneficial ownership of such entity.

      "You" (or "Your") shall mean an individual or Legal Entity
      exercising permissions granted by this License.

      "Source" form shall mean the preferred form for making modifications,
      including but not limited to software source code, documentation
      source, and configuration files.

      "Object" form shall mean any form resulting from mechanical
      transformation or translation of a Source form, including but
      not limited to compiled object code, generated documentation,
      and conversions to other media types.

      "Work" shall mean the work of authorship, whether in Source or
      Object form, made available under the License, as indicated by a
      copyright notice that is included in or attached to the work
      (an example is provided in the Appendix below).

      "Derivative Works" shall mean any work, whether in Source or Object
      form, that is based on (or derived from) the Work and for which the
      editorial revisions, annotations, elaborations, or other modifications
      represent, as a whole, an original work of authorship. For the purposes
      of this License, Derivative Works shall not include works that remain
      separable from, or merely link (or bind by name) to the interfaces of,
      the Work and Derivative Works thereof.

      "Contribution" shall mean any work of authorship, including
      the original version of the Work and any modifications or additions
      to that Work or Derivative Works thereof, that is intentionally
      submitted to Licensor for inclusion in the Work by the copyright owner
      or by an individual or Legal Entity authorized to submit on behalf of
      the copyright owner. For the purposes of this definition, "submitted"
      means any form of electronic, verbal, or written communication sent
      to the Licensor or its representatives, including but not limited to
      communication on electronic mailing lists, source code control systems,
      and issue tracking systems that are managed by, or on behalf of, the
      Licensor for the purpose of discussing and improving the Work, but
      excluding communication that is conspicuously marked or otherwise
      designated in writing by the copyright owner as "Not a Contribution."

      "Contributor" shall mean Licensor and any individual or Legal Entity
      on behalf of whom a Contribution has been received by Licensor and
      subsequently incorporated within the Work.

   2. Grant of Copyright License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      copyright license to reproduce, prepare Derivative Works of,
      publicly display, publicly perform, sublicense, and distribute the
      Work and such Derivative Works in Source or Object form.

   3. Grant of Patent License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      (except as stated in this section) patent license to make, have made,
      use, offer to sell, sell, import, and otherwise transfer the Work,
      where such license applies only to those patent claims licensable
      by such Contributor that are necessarily infringed by their
      Contribution(s) alone or by combination of their Contribution(s)
      with the Work to which such Contribution(s) was submitted. If You
      institute patent litigation against any entity (including a
      cross-claim or counterclaim in a lawsuit) alleging that the Work
      or a Contribution incorporated within the Work constitutes direct
      or contributory patent infringement, then any patent licenses
      granted to You under this License for that Work shall terminate
      as of the date such litigation is filed.

   4. Redistribution. You may reproduce and distribute copies of the
      Work or Derivative Works thereof in any medium, with or without
      modifications, and in Source or Object form, provided that You
      meet the following conditions:

      (a) You must give any other recipients of the Work or
          Derivative Works a copy of this License; and

      (b) You must cause any modified files to carry prominent notices
          stating that You changed the files; and

      (c) You must retain, in the Source form of any Derivative Works
          that You distribute, all copyright, patent, trademark, and
          attribution notices from the Source form of the Work,
          excluding those notices that do not pertain to any part of
          the Derivative Works; and

      (d) If the Work includes a "NOTICE" text file as part of its
          distribution, then any Derivative Works that You distribute must
          include a readable copy of the attribution notices contained
          within such NOTICE file, excluding those notices that do not
          pertain to any part of the Derivative Works, in at least one
          of the following places: within a NOTICE text file distributed
          as part of the Derivative Works; within the Source form or
          documentation, if provided along with the Derivative Works; or,
          within a display generated by the Derivative Works, if and
          wherever such third-party notices normally appear. The contents
          of the NOTICE file are for informational purposes only and
          do not modify the License. You may add Your own attribution
          notices within Derivative Works that You distribute, alongside
          or as an addendum to the NOTICE text from the Work, provided
          that such additional attribution notices cannot be construed
          as modifying the License.

      You may add Your own copyright statement to Your modifications and
      may provide additional or different license terms and conditions
      for use, reproduction, or distribution of Your modifications, or
      for any such Derivative Works as a whole, provided Your use,
      reproduction, and distribution of the Work otherwise complies with
      the conditions stated in this License.

   5. Submission of Contributions. Unless You explicitly state otherwise,
      any Contribution intentionally submitted for inclusion in the Work
      by You to the Licensor shall be under the terms and conditions of
      this License, without any additional terms or conditions.
      Notwithstanding the above, nothing herein shall supersede or modify
      the terms of any separate license agreement you may have executed
      with Licensor regarding such Contributions.

   6. Trademarks. This License does not grant permission to use the trade
      names, trademarks, service marks, or product names of the Licensor,
      except as required for reasonable and customary use in describing the
      origin of the Work and reproducing the content of the NOTICE file.

   7. Disclaimer of Warranty. Unless required by applicable law or
      agreed to in writing, Licensor provides the Work (and each
      Contributor provides its Contributions) on an "AS IS" BASIS,
      WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or
      implied, including, without limitation, any warranties or conditions
      of TITLE, NON-INFRINGEMENT, MERCHANTABILITY, or FITNESS FOR A
      PARTICULAR PURPOSE. You are solely responsible for determining the
      appropriateness of using or redistributing the Work and assume any
      risks associated with Your exercise of permissions under this License.

   8. Limitation of Liability. In no event and under no legal theory,
      whether in tort (including negligence), contract, or otherwise,
      unless required by applicable law (such as deliberate and grossly
      negligent acts) or agreed to in writing, shall any Contributor be
      liable to You for damages, including any direct, indirect, special,
      incidental, or consequential damages of any character arising as a
      result of this License or out of the use or inability to use the
      Work (including but not limited to damages for loss of goodwill,
      work stoppage, computer failure or malfunction, or any and all
      other commercial damages or losses), even if such Contributor
      has been advised of the possibility of such damages.

   9. Accepting Warranty or Additional Liability. While redistributing
      the Work or Derivative Works thereof, You may choose to offer,
      and charge a fee for, acceptance of support, warranty, indemnity,
      or other liability obligations and/or rights consistent with this
      License. However, in accepting such obligations, You may act only
      on Your own behalf and on Your sole responsibility, not on behalf
      of any other Contributor, and only if You agree to indemnify,
      defend, and hold each Contributor harmless for any liability
      incurred by, or claims asserted against, such Contributor by reason
      of your accepting any such warranty or additional liability.

   END OF TERMS AND CONDITIONS

   APPENDIX: How to apply the Apache License to your work.

      To apply the Apache License to your work, attach the following
      boilerplate notice, with the fields enclosed by brackets "[]"
      replaced with your own identifying information. (Don't include
      the brackets!)  The text should be enclosed in the appropriate
      comment syntax for the file format. We also recommend that a
      file or class name and description of purpose be included on the
      same "printed page" as the copyright notice for easier
      identification within third-party archives.

   Copyright 2023 The Android Open Source Project

   Licensed under the Apache License, Version 2.0 (the "License");
   you may not use this file except in compliance with the License.
   You may obtain a copy of the License at

       http://www.apache.org/licenses/LICENSE-2.0

   Unless required by applicable law or agreed to in writing, software
   distributed under the License is distributed on an "AS IS" BASIS,
   WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
   See the License for the specific language governing permissions and
   limitations under the License.
```

### Fonts, icons and assets under other licences

- **Outfit:** SIL Open Font License 1.1, text bundled beside the font (`applications/app-kit/src/assets/fonts/outfit/OFL.txt`).
- **Codicons:** Creative Commons Attribution 4.0 International, https://creativecommons.org/licenses/by/4.0/.
- **Feather icons:** MIT, © Cole Bemis (https://github.com/feathericons/feather/blob/main/LICENSE).
- **"Dirty car" by 3D Error 404:** Creative Commons Attribution 4.0 International.
- **Poly Haven assets:** CC0 1.0, https://polyhaven.com/license.
