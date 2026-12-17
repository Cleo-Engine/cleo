# Cleo engine architecture implementation plan

Planned 2026-12-17 against `3dd45a61`. The [exploration](engine-architecture-exploration.md) contains the audit and original item numbers. Milestones 1–4 are implemented (`848db04b` through the physics ports change). See the [lifecycle decision](engine-lifecycle.md) and [verification results](#verification-and-handoff). Serialized scenes keep the `{ scene, textures }` shape; normalization is versioned internally. The [independent work](#independent-work) is done except the GPU measurements for the forward draw experiment. [Data-bound assets](#5-data-bound-assets-in-a-later-release) are implemented for a separate release, the old URL fields removed.

## Decisions

- A failed startup can be retried on the same engine after rollback. **Shutdown is final.** Create a new engine to start again.
- **Shutdown disposes the attached scene.** Switching scenes or calling `releaseScene()` leaves the outgoing scene with the host. A host that needs to keep its scene must release it before shutdown.
- **`CleoEngine.scene` becomes `Scene | undefined` in milestone 1.** Ship the downstream fixes with the signature change.
- **Data-bound streaming ships separately, later.** Remove the old node URL fields without migration or compatibility accessors. This exception applies only to those fields.

Keep the scene graph, authored node identities, physics PAL, graphics RHI including the null device, optional modules and runtime/tooling split. Work in the engine and its tests. Include application changes where an engine contract changes. No Studio or Creator redesign is needed.

## Delivery order

| Milestone | Audit items | Start when | Exit condition |
| --- | --- | --- | --- |
| 1. Lifecycle and public scene type | 1–6 | First | One startup and loop, safe retry, terminal teardown and checked consumers |
| 2. Resource ownership and services | 7, 21 | Lifecycle tests cover switch, release and shutdown | Late work cannot affect a new scene or the next engine |
| 3. Typed optional features | 10, 12 | Factory typing can start independently. Scope registration after 2. | One complete typed service, validated registration and isolated mutable state |
| 4. Frame, scene and document boundaries | 11, 13, 14 | Record behavior in 1. Extract after the relevant ownership and feature contracts settle. | Matching frame traces and canonical round trips through both parsers |
| Supporting work | 8, 9, 15–20 | Baseline API and tests in 1. Other work can proceed independently. | Reviewed API changes, preserved test inventory and measured performance decisions |
| 5. Data-bound assets | Additional content direction | After 2–4, in a separate release | Scripted parent binding works across all six targets and old URL fields are gone |
| Conditional | 22–25 | Only on the triggers below | Separate, evidence-backed decisions |

## 1. Lifecycle and public scene type

### 1A. Capture the contract first

Start with `tests/engineLifecycle.test.ts`. Construct a real engine with fake system boundaries, deferred promises and a controllable animation-frame queue. Keep callbacks even after cancellation so a test can deliver a stale one. Count acquisitions, hook calls, ticks, releases and outstanding handles. Existing stepping tests construct a partial engine through its prototype, so they cannot establish constructor or startup behavior.

| Scenario | Required observation |
| --- | --- |
| Two overlapping `initialize()` calls, then two `run()` calls | Same pending promise, one device request, one input binding, one resize listener, one hook pair, one world and at most one pending frame |
| Failure during acquisition, shader preparation, either hook or world creation | All callers see the failure, `initializeError` is set, no frame starts and teardown runs once per acquired resource. A fresh attempt succeeds and clears the error. |
| Shutdown before startup, without a scene, after release, twice or from `onUpdate` | No exception, no new frame, no double disposal. An attached scene is disposed once. |
| Shutdown while awaiting a device, shader slice, hook, physics load or `replacePhysics()` | Resolve the old work after a new engine starts. No stale device publication, worker, hook, scene mutation or loop survives. |
| Detach, reattach, then invoke the previous callback | The old callback cannot tick, reschedule or clear the new handle. A headless engine never schedules a frame. |
| A → B → shutdown and A → release → shutdown | Only B is disposed in the first case. A remains host-owned in both. Rebinding the same scene never destroys it. |

Pair each set of failing cases with its fix. Keep the existing [stepping](../../tests/engineStepFrame.test.ts), [project reset](../../tests/engineProjectReset.test.ts) and [renderer initialization](../../tests/rendererInitialize.test.ts) suites passing. Snapshot the public declarations before 1B.

### 1B. Make scene absence explicit across consumers

Change the backing field and getter in [engine.ts](../../src/core/engine.ts) together. Remove the definite assignment assertion and the cast in `releaseScene()`. Read the scene once per operation. After a callback or await that can switch scenes, verify that the captured scene is still current before using it.

- In [HostRuntime](../../applications/host/src/hostRuntime.ts), keep a required scene only where a completed boot guarantees it. Check that invariant at the host boundary. Stop the ticker and clear host registration before delegating final teardown to the engine. Keep the outgoing scene disposal on permanent replacement.
- In the player, handle boot, scene handoff and teardown explicitly. Defer script refresh until a scene exists, let optional observers skip missing scenes and return a clear unavailable result for commands that require a camera or node.
- In Studio, distinguish the editor scene from the active play scene. Narrow at the operation boundary for viewport, inspection and capture work. Avoid blanket non-null assertions or a fabricated empty scene.

An in-memory TypeScript check with just the getter widened found the following impact. The host reads engine source. Studio, Creator and App Kit were checked with freshly emitted in-memory declarations. Rebuild declarations before repeating the application checks.

| Consumer | Diagnostics | Fix and regression case |
| --- | ---: | --- |
| Host `hostRuntime.ts` | 1 | Guard the required getter. Boot, replace, dispose and verify the world and scene are released once. |
| Studio `features/EngineContext.tsx` | 5 | Pass a known destination to autoload transfer. Capture the intended scene before delayed starts and skip if released or replaced. Test closing or switching tabs during that delay. |
| Studio `features/agentBridge/{bridgeHost,gameUi,play,shots}.ts` | 10 | Check for an active play scene before commands, watches and captures. Verify an absent play scene cannot redirect edits to the editor scene. |
| Studio `player/boot.tsx`, `player/embed/commands.ts`, `player/session.tsx` | 5 | Check UI lookup, successful load results, camera flights and script refresh across boot and unload. |
| Creator and App Kit | 0 | Repeat both checks against the rebuilt declarations. |

### 1C. Give startup and the loop separate owners

The lifecycle moves from new to initializing to ready. Failure returns the engine to new. Shutdown from any state is terminal. Pause, loop attachment and a pending request to run are independent.

1. Return the stored promise directly from `initialize()`. Publish it before invoking reentrant progress callbacks or hooks. The first caller supplies progress options. A ready engine resolves immediately.
2. Track one run request across startup. Consume it only on success while attached. On failure clear it so a later explicit initialization alone cannot start the loop. Preserve the immediate first tick, timestamp reset on actual start and existing attach semantics.
3. Give each frame chain a generation. Check it before clearing the handle and after ticking. Invalidate it on detach or shutdown, even when no frame is pending. A thrown tick must release loop ownership. Use an explicit empty handle so a valid frame ID of zero can be cancelled.
4. On shutdown mark the engine terminal immediately. Reject pending and future initialization with a distinguishable cancellation or closed-engine error. Ignore late `run()`, attach, step and draw calls. Reject new scene installation and physics replacement. If shutdown happens inside a tick, skip subsequent phases and finish resource destruction as the current callback unwinds.

### 1D. Make failure and final cleanup safe

Keep a reverse-order cleanup list per attempt. Record cleanup before a partially allocating operation can throw. Transfer ownership on success. Guard continuations after awaits and host callbacks. Cancellation must also reach the subsystem that publishes a result.

- [Renderer](../../src/graphics/renderer.ts) publishes the device inside `_initializeOnce()`. Check cancellation before `setDevice`, after shader yields and before installing resolvers. Destroy an abandoned device locally. Add idempotent renderer cleanup for partial targets, passes, profilers, caches and owned workers. Reset failed startup state so retry can prepare a clean renderer while preserving host canvas and viewport bindings.
- [PhysicsSystem](../../src/physics/physicsSystem.ts) currently catches world creation errors. Surface a failed world build to the engine while preserving the documented backend fallback when a library fails to load. Dispose a failed or superseded world, executor and pending worker. Preserve configured physics settings on retry. A failed replacement leaves the old world active.
- Undo only the attempt's input and resize registrations. Handle the headless `NullDevice` without installing DOM listeners. Engine rollback covers engine-owned acquisitions. Document that arbitrary side effects in host hooks need host cleanup before retry.
- On final shutdown invalidate work, stop frame delivery, dispose the attached scene while physics and graphics are usable, then release scene work, systems, listeners, caches and finally the owned device. Clear `CleoEngine.instance` and global bindings only if still owned by this engine. Continue cleanup if one disposer fails and report the error.

Finish with a sequential engine test, including late resolution from the first engine. Record the lifecycle, ownership and API changes in a short decision record and release notes.

## 2. Resource ownership and services

Separate three lifetimes before introducing an internal `EngineContext`. Start with one resource per lifetime and move its cleanup with it. Keep the public engine, scene and renderer as facades.

| Owner | Examples | End of lifetime |
| --- | --- | --- |
| Active scene attachment | AI and physics bindings, in-flight view work, scene-specific worker replies | On a switch or release, invalidate the attachment, cancel its work and clear back-references including `scene.ai`. Retain reusable scan uploads on view switches. Use `Renderer.releaseSceneWork()` on project release. |
| Scene | Node graph, script listeners, scheduled callbacks, owned meshes, audio voices and feature subscriptions | `Scene.dispose()` closes the scene scope. The host disposes discarded scenes after switching or release. Reattaching a retained scene creates a fresh attachment. |
| Engine or shared asset owner | Input, device, renderer, physics world, feature services, shared textures and asset reads | Release each scene's claim separately. Cancel shared reads only when no consumer remains. Close engine services before destroying their device. |

1. Exercise A → B → release with an unresolved preload, live-data subscription, physics reply and scan upload. Complete them out of order, then reattach A. Check that B received no A data, stale work cannot target the new attachment, shared assets survived and final counts return to baseline. Extend `scenePreload`, `sceneDisposeSever`, `dataHub`, `scanUploads` and `engineProjectReset`.
2. Implement an idempotent cleanup scope with cancellation for work that supports it and identity checks for late results. Tie a preload to its requester or explicit transfer. Dispose aborted partial scenes. Preserve asset cache ownership separately from scene cleanup.
3. Compose services in `CleoEngine`. Start with input and the acquired RHI `Device`, then feature state, scripts, assets and events. Inject only the ports a collaborator uses. Keep legacy accessors delegating during migration. Remove each mutable global after its last caller moves. Verify sequential headless and graphical boots, including switching between them.

## 3. Typed optional features

1. Pilot the `precipitation` factory in [the registry](../../src/core/features/registry.ts), [Weather](../../src/modules/weather/index.ts) and [ScenePrecipitation](../../src/core/scene/scenePrecipitation.ts). Replace the concrete `Pick` with a consumer-owned interface. Type registration and lookup from one key-to-signature map. Compile-check the real rig, null service, wrong arguments and wrong result. Prevent an untyped overload from accepting invalid typed calls.
2. Validate a batch before committing it. Preserve idempotent reinstall of the same module. Reject conflicting IDs, duplicate factories or parsers and dependency cycles with their paths. Existing `dependsOn` orders present modules. Keep missing optional peers legal and express any genuinely required dependency separately. A failed batch leaves registry version, listeners and services unchanged.
3. Keep immutable module definitions available before boot. Move mutable installation, restrictions, absent names, notifications and caches into an engine-owned feature set. Account for the player installing modules before constructing the engine. Separate registration from effectful activation. For example, `modules/data` creates a shared hub at install time. Preserve early page records and tokens, retain the config unsubscribe function and clear hub access on teardown.
4. Test installed, restricted and omitted features through the full barrel and published loaders. Include `data` without `sequencer`, Element Models, point clouds, splats and Volume Scans. Preserve `gameUi`, plain-node fallback and null render services. Run `featureModules`, `featureCatalog`, `runtimeBarrel`, `dataBinding` and `dataHub`. Extend one factory family per follow-up change.

## 4. Frame, scene and document boundaries

### Frame and event contracts

Record traces before extracting code. Compare live, paused, manually stepped, headless, scene-free and render-disabled frames. Preserve this order in [the engine](../../src/core/engine.ts) and [the scene](../../src/core/scene/scene.ts).

1. Compute scaled and unscaled deltas. Begin input with real time. Clamp only live deltas.
2. When unpaused, update physics and advance application time in milliseconds. With a scene, update it even while paused.
3. Inside scene update, trace timers and node callbacks, gameplay event delivery before 2D physics and cameras, late updates and the final engine event flush. Gameplay delivery waits for started, unpaused play. Engine dirty notifications still flush while paused.
4. With an unpaused scene, hand work to physics `endFrame` using the next scale. With a scene and rendering enabled, draw if a renderer exists. Call engine `onUpdate`, then end input. Retain live-only statistics.

Document domain events, state notifications and infrastructure signals separately. Test dispatch order, listener removal during delivery, error handling, pause and disposal with `nodeEvents` and `eventStress`. Keep current time scaling and worker handoff. A new fixed simulation clock would require a separate decision.

### Extract one owner per change

- Begin with `SceneScheduler`. Move scheduling, cancellation, repeat handling and transfer of pending timers together. Test self-cancellation, despawn, process modes and moving autoload subtrees. Keep `Scene.scheduleAfter` and `scheduleEvery` delegating.
- Next isolate scene indexes behind lookup and invalidation methods. Preserve traversal order, name collisions, IDs, group membership and typed lists. Use `sceneTypedLists` and randomized tree mutations.
- Consolidate renderer acquisition and teardown from 1D into a device owner. Separate frame execution from persistent resources only after traces pass. In physics, narrow the stepper and query interfaces as consumers move, retaining a single world and the backend contract matrix.

### Canonical scene data

Build golden fixtures before moving repairs out of [parseNodeJson](../../src/core/scene/nodes/parseNodeJson.ts). Cover legacy Player Spawn → Start Point, physics properties → collider/trigger children, legacy occluders, node references, property paths and optional data bindings. Preserve IDs and existing feature restrictions.

Introduce a versioned normalization step shared by `Scene.parse`, `parseSliced` and direct subtree construction. Apply optional migrations through registered handlers. Keep sliced loading cancellable and avoid repeated whole-tree walks. Require normalization twice to equal normalization once, sync and sliced graphs to agree, and load → save → reload → save to stabilize. Add cases to `startPoint`, `sceneParseSliced` and `dataBinding`. Exclude the retired streaming fields from conversion.

## Independent work

### Test inventory and boundaries (8, 9, 19)

- Record test names by project and backend before changing [Vitest configuration](../../vitest.config.ts). Classify unit, contract, component, integration, numerical and end-to-end tests. Split fast feedback from expensive numerical and filesystem runs. Compare the combined inventory including repeated Cannon, Rapier and Jolt runs before changing CI.
- Run the [timeout comparison](engine-architecture-exploration.md#test-runtime-follow-up) with one worker and normal concurrency under comparable load. Separate cold and warm cloud imports from horizon math, and water flow and wake time from collection. Set a fast-suite budget from repeatable measurements. Keep shader integration coverage if extracting pure math.
- Extend `runtimeBarrel`, `physicsBackendBoundary` and `rhiIsolation` to guard optional imports, tooling, backend libraries and native graphics access. Track dependency cycles and new mutable global state against a reviewed baseline. Add short decision records with alternatives, consequences and rollout when changing lifecycle, feature ownership, serialization or API guarantees.

**Status 2026-12-17.** `npm run test:inventory` lists every collected test by project and class without running any. [testSuites.mjs](../../tools/testSuites.mjs) separates 15 integration and 18 numerical suites. `npm run test:fast` runs the other 9,162 tests in 583 files in about 200 s, against about 290 s for `test:engine`, on six workers. Collection dominates: 1,794 s of worker time importing the engine against 109 s inside tests, so import cost is the next lever. The inventory is identical before and after the configuration change, and CI is unchanged. The sun-disc case took 10 to 15 s, all of it importing the cloud renderer, and now takes milliseconds through [sunDiscHorizon.ts](../../src/graphics/sunDiscHorizon.ts). Water waves took 25 s on one worker and 19 s on six, with the longest case (still-water rings) at 5 to 6 s, well inside its limit. `projectSdk` failed twice in one short window ("Vitest failed to find the current suite" in its child run) and passed in every other run, including six consecutive reruns. It is recorded as intermittent. [architectureBaseline.test.ts](../../tests/architectureBaseline.test.ts) ratchets import cycles (5 cycles over 40 modules) and mutable module state (163 bindings) against a reviewed baseline. Set the fast-suite budget once more runs on a quiet machine agree.

### Forward draw experiment (15)

In [ForwardPass](../../src/graphics/render/forwardPass.ts), share final shader selection with drawing, including skinning, parallax and extras. Apply reusable [DrawSortKeys](../../src/graphics/shaderOptimizer/drawSort.ts) records at both opaque collection sites. Sort by program, material and near-to-far depth bucket. Keep ties stable, preserve submesh order and append the selected tail after sorting. Never sort inside the shared transparent submission helper.

Test actual submission order in both pipelines. Preserve selected transparent nodes, highlights and culling exceptions, custom material precedence, point cloud depth before the snapshot, refraction copies and glass, smoke and splat order. Separately compare nearest-depth ordering for intact deferred instance groups, including singleton groups.

Compare baseline and candidate with the same camera path on WebGL2 and WebGPU. Record device, resolution, warm-up, repeated CPU queue and GPU pass times, pipeline and material switches and draw counts for heavy overlap and low-overlap material diversity. Keep only repeatable gains with no material regression or visual change. Revert an inconclusive experiment independently of lifecycle work.

**Status 2026-12-17.** Both forward opaque queues can sort by program, material and depth bucket through [forwardSort.ts](../../src/graphics/render/forwardSort.ts). Drawing and the sort share `forwardShaderType`, and the selected tail keeps its place. Instance groups can be ordered nearest group first, singletons included. Both are behind `Renderer.forwardOpaqueSort` and `Renderer.instanceGroupDepthSort`, experimental and off. Their order is unit-tested. The WebGL2 and WebGPU measurements are still open: toggle each flag on the same camera path and record the numbers listed above before switching either on by default, or remove it.

### Cleanup and API (16–18, 20)

- Add a reporting-only `tsconfig.unused.json`, exclude generated Assimp and Naga sources and start with `noUnusedLocals`. Remove verified dead imports and private state in small tested batches. Investigate missing reads before deleting write-only fields. Standardize intentional unused callback parameters before enforcing `noUnusedParameters`.
- Snapshot script and embedding declarations from the full engine and published runtime. Classify stable, tooling, experimental and internal exports. Review diffs for the getter and streaming removal separately. Verify decorators, script resolution and published boot before introducing package subpaths.
- Decide the two throwing [AnimatedModel factories](../../src/animation/animatedModel.ts) from actual usage. Prefer deprecation with a tested loader path if there is no runtime-safe implementation. Keep tooling imports out of `cleoCore`. Remove public names only in a documented breaking release.

**Status 2026-12-17.** `noUnusedLocals` is enforced by `npm run typecheck` after removing 44 unused imports and 42 dead locals, fields and private methods. Each write-only field was checked for a missing read first. `npm run typecheck:unused` still reports 32 unused parameters, mostly overridable `Node` hooks whose names scripts see, so `noUnusedParameters` waits on an API decision. The [public API report](public-api.md) classifies every export, and `AnimatedModel.fromPath` and `fromFile` now load through the installed importer. Decision records: [lifecycle](engine-lifecycle.md), [scene normalization](scene-serialization.md), [public API](public-api.md).

## 5. Data-bound assets in a later release

**Breaking change.** Projects using node URLs must be reauthored with project data sources and Data Binding children. Old URL-only nodes will no longer fetch content. Existing project asset references remain valid. Do not synthesize bindings, translate old fields or retain deprecated script access.

1. **Define the binding script contract.** Keep [DataBindingNode](../../src/core/scene/nodes/dataBindingNode.ts) property mapping and smoothing intact. Add a distinct asset path that works without a property string. A project source supplies a keyed record. The binding script receives the record, typed parent access and cancellation, chooses an asset and processing options, and requests an update through the parent's asset interface. Start with an asset ID or URL in an existing string field. Keep transport credentials in the source or host.
2. **Prove the model path.** Reuse [remote model loading](../../src/remote/urlModelContent.ts). Let the script choose how to handle missing materials, embedded materials and textures. Stage changes until ready unless progressive reveal is requested. Keep runtime parts out of authored saves. Test both reveal modes, failure, repeated identical records and two responses arriving in reverse order. Only the latest valid request may commit.
3. **Add the remaining targets.** Reuse point cloud and Gaussian splat range reads, capture workers, orientation and centering options, previews and GPU upload lifetimes. Bind a Volume Scan's volume asset, a sound's sample and a sprite's visual asset through distinct typed adapters. Exercise reparenting, disabling a binding, source changes, scene release and an omitted target feature. Cover progress, failure, stale completions and disposal.
4. **Animate scan sequences.** When multiple scans are available, expose a toggle alongside selection. Proposed first version advances discrete scans on scaled scene time, holds the last ready scan during loading and limits prefetch to the next scan. Verify single-scan behavior, pause, looping, cancellation and bounded GPU residency. Confirm cadence and whether interpolation is needed before implementing this part.
5. **Cut over together.** Remove `contentSource`, `contentUrl`, `contentAuth`, `showWhileStreaming`, `contentUp` and `contentCentre` from the relevant nodes, readers, writers and public field contracts. Update Studio source controls, node creation, material editing, publish asset collection and examples in that release. Test that old fields are ignored and omitted on save, trigger no requests and never produce a generated binding. Keep the lower-level loaders used by bindings.

**Status 2026-12-17: steps 1 and 2** (`800e3c5c`). A Data Binding with `mode: 'asset'` hands each new record to its `onRecord(record, binding)` hook. A binding script overrides it to choose the asset and options and calls `binding.request({ asset, options })`. Without a script it shows the asset its `field` names. The context carries the typed parent and a signal that the next record aborts. A different request cancels the one still loading, the same request again loads nothing new, and the parent's content goes when the binding moves or leaves. Credentials come from the source (Auth: Cookies), never from the script. The contract is in [boundAsset.ts](../../src/core/scene/boundAsset.ts), marked experimental. A Model node implements it in [boundModelContent.ts](../../src/remote/boundModelContent.ts): addresses go through the remote model loader, now cancellable, and other names instantiate project templates. `ready` stages the parts until their images are in, and `progressive` shows each part as it is made. The script's material and `process` callback run on each part before it shows. Parts are runtime-only and never saved.

**Steps 3 and 4** (`14133328`, `28538ab6`). Point Cloud and Gaussian Splats read a bound capture through their existing stream ([BoundScanContent](../../src/core/scene/nodes/contentSource.ts)), with `reveal`, `up` and `centre` options. A node streams one capture at a time, so `ready` there hides the node until the new content is complete rather than keeping the old one: keeping both would need a second stream and GPU set per node. A failed or cancelled request restores the previous bound content. Volume Scan reads a bound scan whole into a read-ahead stream and swaps it in one frame (the renderer writes a read-ahead scan without its per-frame budget); `progressive` replaces at once and fills in slab by slab. Volume files are now readable by range from an address. Sound plays a bound sample (project id or audio file) and restarts voices that were playing; Sprite shows a bound image whole in place of its tile and saves its own tile. Samples and images a target read from an address are released when replaced, cleared or when the scene closes. A binding now reports a request it cannot make, so a parent whose feature is omitted (parsed as a plain node) is logged. Sequences: `animate`, `volumeSequence`, `scansPerSecond` (default 4) and `sequenceLoop`, or a binding's `options.sequence`. Cadence follows the proposal without interpolation: discrete scans on scaled scene time, the current scan held until the next is read whole, one swap per frame and no catch-up, only the next read ahead (CPU: one extra scan; GPU: one scan per node). An unreadable scan is dropped from the sequence with a warning. [dataBindingTargets.test.ts](../../tests/dataBindingTargets.test.ts) covers every target, the omitted feature, both reveals, failure, cancellation, stale completions, sign-in, release on scene close, and sequence pace, hold, pause, loop, single scan, read-ahead bound and saving.

**Step 5: cut-over** (player contract 100). `contentSource`, `contentUrl`, `contentAuth`, `showWhileStreaming`, `contentUp` and `contentCentre` are gone from Model, Point Cloud and Gaussian Splats nodes, their readers and writers, the runtime exports (`ContentSourceFields`, `contentKeyOf`, `read/writeContentSource`, `UrlModelLoad`) and `urlModelContent.ts`. [retiredContentFields.test.ts](../../tests/retiredContentFields.test.ts) checks that a scene saved with them opens with each node on its own asset, fetches nothing, saves none of them and makes no binding. Studio drops the Source, URL, Sign-in and Show while streaming rows and the Model Source card; the scan cards keep the Asset row and say what a binding shows. Add ▸ Data ▸ Model (URL) became Model (Data Binding), an empty Model with an asset binding under it. The Data Binding card has a Binds row and shows the parent's bound state in Live. The Volume Scan card has Animate beside the asset with the ordered scan list; asset references, bundle remapping and publish collection include `volumeSequence`. Bound models now fire the content events. `tools/remoteSmoke` drives its six nodes through page-fed bindings (not run here: it needs Electron and a GPU). The lower-level loaders stay. Docs: [Assets from data](../studio/data.md#assets-from-data), the model, point cloud, splat and volume scan pages, and the file formats reference.

Use `contentStreaming`, `dataBindingAssets`, `dataBindingTargets`, `retiredContentFields`, `dataBinding`, `dataHub`, `volumeScanEngine`, `scanUploads` and Studio's `scanPublish` as starting points. Verify local assets still load in a published build with Live data omitted.

## Conditional work

| Item | Trigger | Smallest useful experiment |
| --- | --- | --- |
| 22 | A pass depends on undocumented peer ordering | Declare one input and output in the existing render graph and compare schedules and frame captures. |
| 23 | A node duplicates runtime state across capabilities | Extract one owned capability behind the node. Compare serialization, identity and disposal. |
| 24 | Frame traces are stable and a simulation needs replay | Record seeded inputs, fixed deltas and command order. Compare inline and worker traces at equivalent simulation steps. |
| 25 | An embedder needs concurrent engines | Demonstrate sequential teardown first. Then test two contexts for input, device, feature, asset and script isolation. |

## Verification and handoff

On 2026-12-17 the original three suites passed all 14 tests. The new shutdown test then reproduced the missing-scene exception against the original engine. After the changes, all 32 tests in the four lifecycle suites passed, including 17 engine lifecycle cases. The 21 consumer diagnostics in 1B were resolved. The host integration suite exercises a packed application's entry scene, replacement and disposal during a pending scene change.

The engine typecheck and declaration build passed, as did Host, Studio, Creator and App Kit typechecks. All 23 Host tests and 60 targeted Studio tests passed. The six-worker engine and backend run reported 9,864 passes, four skips, three timeouts and a Vitest worker communication timeout. All 32 tests in the single-worker rerun of `projectSdk`, `hotReload`, `companionRelease` and `releaseNotes` passed with the original timeouts. This was not a clean single run. On Windows the two release suites needed the Git index's LF line endings on the three imported command-line scripts because Vite moved their shebangs below generated code with CRLF.

Graphics lifecycle coverage uses controlled devices and stub contexts. Real browser drivers and GPU timings remain unverified. Keep the data-bound content changes in milestone 5.

Milestones 2–4 landed as `0db3a9b2` (resource ownership), `30185cdf` (features), `afadbe6e` (frame traces and scheduler), `e579fe00` (scene indexes), `78309618` (normalization), `d2e017ee` (renderer device owner) and the physics ports change. Frame stepping now depends on `PhysicsStepper`, audio occlusion and weapon hits on `RaycastQuery`, and carried props on `SphereSweepQuery`, all in [ports.ts](../../src/physics/ports.ts). The engine still owns a single `PhysicsSystem`, and `CleoEngine.physics` is unchanged. After that change the six-worker engine and backend run passed cleanly: 642 files, 9,891 passes and four skips. All 23 Host tests passed. The engine typecheck, declaration build, and the Host, Studio, Creator and App Kit typechecks also passed. `cursorHold` now uses a real headless engine because input is supplied by the constructor.

Run the first two commands after each lifecycle change. Run the declaration and consumer checks together for API changes.

```sh
npm run typecheck
npm run test:engine -- --minWorkers=1 --maxWorkers=1 tests/engineLifecycle.test.ts tests/engineStepFrame.test.ts tests/engineProjectReset.test.ts tests/rendererInitialize.test.ts
npm run build
npm --prefix applications/host run typecheck
npm --prefix applications/studio run typecheck
npm --prefix applications/creator run typecheck
npm --prefix applications/app-kit run typecheck
```

Before integrating each milestone, run `npm run test:engine` and affected application tests, including `npm run host:test` for lifecycle changes. Record the commit, checks, remaining risks and any public behavior changes against the corresponding audit items. Keep each extraction independently reversible. Release the new scene type with its callers and the streaming removal with its authoring and publishing changes.
