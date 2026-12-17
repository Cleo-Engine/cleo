# Cleo engine work plan and architecture notes

Reviewed 2026-12-16 against commit `5ee0efcb` and the local working tree. Scope covers the engine runtime and engine tests. Studio and Creator are outside this plan.

## Where to resume

Use the [implementation plan](engine-architecture-plan.md) for the agreed lifecycle, downstream type changes, delivery order and acceptance tests. It supersedes the open choices below. Data-bound streaming is a later breaking change with no migration for the URL fields.

Milestone 1 is implemented in the working tree. See the [lifecycle decision](engine-lifecycle.md) for the new startup, scene and shutdown contracts. Resume with [resource ownership](engine-architecture-plan.md#2-resource-ownership-and-services). The [forward opaque queue](#opaque-draw-ordering-and-forward-overdraw) remains an independent experiment. The findings below describe the audited revision.

### Changes since the first audit

| Area | Current evidence | Implication for the next change |
| --- | --- | --- |
| Public API and saved scenes | The runtime exposes `App` and Start Point. The UI feature still uses the ID `gameUi`. Start Point tests (`tests/startPoint.test.ts`) cover loading legacy Player Spawn data and saving the new names. | Use current names in new fixtures. Preserve stored IDs and test old documents through load, save and reload. |
| Optional features | Module registration (`src/modules/all.ts`) now includes live data, Element Models, point clouds and Gaussian splats. Property paths are shared in `src/core/properties/propertyPath.ts`. | Extend the current feature contracts. Exercise each feature both installed and omitted, including a data binding with Cinematics disabled. |
| Resource ownership | Renderer.releaseSceneWork (`src/graphics/renderer.ts`) already releases GI, probes, point clouds and splats. Scan upload tests (`tests/scanUploads.test.ts`) cover temporary retention and re-upload. | Distinguish a view switch, scene release and final disposal. Verify delayed reads, worker replies and live-data subscriptions across those transitions. |
| Existing checks | Renderer initialization (`tests/rendererInitialize.test.ts`), engine stepping (`tests/engineStepFrame.test.ts`), project reset (`tests/engineProjectReset.test.ts`) and runtime imports (`tests/runtimeBarrel.test.ts`) already have tests. | Reuse these suites. Engine-level startup, shutdown and restart still need their own regression tests. |

Local work on fullscreen, scene highlights, GPU reporting and splat sorting was present during review. Recheck those interfaces before editing related files. Keep the scene graph, PAL, RHI and optional module boundaries intact during extraction.

## Executive assessment

Cleo is a sophisticated modular monolith. Its strongest designs are at external/backend boundaries: the physics abstraction, graphics device abstraction, runtime/tooling split, optional feature loading, deterministic simulations, and extensive behavioral tests. Its main design pressure is architectural concentration: central runtime objects and process-global registries coordinate too many responsibilities.

| Area | Assessment |
| --- | --- |
| Physics backend design | Strong ports-and-adapters boundary |
| Graphics backend design | Strong RHI boundary, with global ownership concerns |
| Optional feature system | Good microkernel concept; weakly typed and process-global |
| Runtime/tooling separation | Good build-time boundary (`cleoCore` versus `cleo`) |
| Scene/node model | Productive authoring model, increasingly overloaded |
| Renderer composition | Internally modular but centrally coordinated and cyclic |
| Lifecycle/resource ownership | Important correctness gaps and inconsistent contracts |
| Testing | Broad and behavior-oriented, but slow and insufficiently classified |
| Public API | Powerful but very broad, increasing compatibility obligations |

## Confirmed or high-confidence correctness findings

### Engine shutdown does not stop the frame loop

`src/core/engine.ts` marks the engine unready during `shutdown()`, but the audited implementation neither cancelled the pending animation frame nor detached/stopped the loop. `_gameLoop()` did not check readiness and could continue ticking and scheduling frames after physics, AI, and input had been cleared.

Risks:

- updates and rendering after shutdown;
- repeated errors against cleared systems;
- retained engine resources through the animation-frame callback;
- accidental restart of the loop by an already queued callback.

Required behavior: shutdown invalidates the active loop, cancels the pending frame, clears its handle, and prevents stale callbacks from scheduling another frame.

### Shutdown assumes a scene exists

The audited engine declared `_scene` with a definite-assignment assertion, while construction and `releaseScene()` allowed it to be absent. `shutdown()` called `this._scene.stop()` unconditionally.

Valid sequences that must not throw:

- construct, initialize, shutdown without installing a scene;
- release scene, then shutdown;
- initialization failure followed by cleanup.

Make scene absence explicit (`Scene | undefined`) and resolve every resulting compiler error intentionally.

### Initialization is not concurrency-safe

CleoEngine.initialize (`src/core/engine.ts`) checks only `_ready`. The renderer already shares its device acquisition promise. Overlapping engine callers can still repeat input setup, shader preparation, initialization hooks and physics setup after that promise resolves. Each pending `run()` can also start its own loop.

Store a single in-flight initialization promise and return it to every concurrent caller. Decide and document whether a failed initialization may be retried.

### Repeated `run()` calls can create multiple loops

The engine has no running-state guard. Each call after readiness can start a new animation-frame chain. The chains share a timestamp and overwrite the same frame handle, so they can repeat update and render work even when little simulation time has elapsed.

Track loop ownership explicitly. An existing loop or `running` state must make subsequent `run()` calls no-ops.

### Partial initialization is not rolled back

Input and the resize listener could be installed before later shader or physics initialization failed. The catch path stored the error but did not unwind completed stages. A retry could then duplicate or replace global state.

Initialization should be transactional: record acquired stages and release them in reverse order on failure.

## Test runtime follow-up

Both files timed out in the original broad run. The focused rerun used one Vitest worker with other local work running, so the timings describe this machine under load.

| Case | Rerun on 2026-12-16 | Next investigation |
| --- | --- | --- |
| Sun-disc horizon (`tests/skySunDisc.test.ts`) | Timeout reproduced at the 90 s limit. The other seven tests passed. | The failing case awaits a dynamic import of `graphics/render/clouds` before two assertions. Time cold and warm imports separately. If loading dominates, extract the pure horizon calculation into a small module and retain a separate shader integration check. |
| Water waves (`tests/waterWaves.test.ts`) | All 15 passed. The wavelength case took 1.3 s against a 30 s limit. The file took 51.9 s overall. | Compare worker counts under similar load. Time the longer flow and wake cases before changing sampling or tolerances. |

Repeat the comparison with `npm run test:engine -- --minWorkers=1 --maxWorkers=1 tests/skySunDisc.test.ts tests/waterWaves.test.ts`, then omit the worker flags. Track import and simulation times separately.

## Unused and obsolete code signal

Running TypeScript with `noUnusedLocals` and `noUnusedParameters` produced roughly one hundred diagnostics. Many unused parameters are intentional callback or public API shapes, but the following categories warrant cleanup:

- unused imports throughout AI, scene nodes, rendering, physics, and terrain;
- unused constants such as `MAX_PENDING_FRAMES` in `graphics/gpuProfiler.ts` and `ATTRIBUTES` in `terrain/terrain.ts`;
- write-only fields such as `_channels` in `graphics/texture.ts` and `_vertexCount` in `graphics/tilemap/tileMesh.ts`;
- unused scratch state such as `_originScratch` in `physics/physicsSystem.ts` and several CSM scratch matrices in `graphics/render/shadows.ts`;
- unused private methods such as `_needsCreationTimeSize()` in the audited WebGPU device and `loadTexture()` in the glTF loader;
- public-looking `AnimatedModel.fromPath` and `fromFile` factories that only throw “not yet implemented.”

Before deleting a write-only field, verify whether it represents abandoned functionality or a missing read (which could be a bug). Handle public factories by implementing, deprecating, or removing them at an intentional API boundary.

Introduce unused-code enforcement incrementally:

1. Add a separate `tsconfig.unused.json` with `noUnusedLocals` first.
2. Remove definite private/import findings.
3. Standardize `_parameter` for intentionally unused interface parameters.
4. Enable `noUnusedParameters` only after callback conventions are consistent.
5. Exclude generated Assimp and Naga sources.

## Designs worth preserving

### Physics PAL

`src/physics/pal/world.ts` is a strong ports-and-adapters boundary. Engine objects use an engine-owned, handle-based contract rather than Cannon, Rapier, or Jolt native objects. Simulation subdivision is controlled above the backend, capabilities describe optional behavior, and contract tests compare implementations.

Potential refinement: split the very large type surface into intersecting capability interfaces (`BodyWorld`, `JointWorld`, `QueryWorld`, `VehicleWorld`, `PhysicsStepper`) while retaining a single world object at runtime. This enables narrower dependencies and smaller test doubles.

### Graphics RHI and null device

WebGL2, WebGPU, and the null device share engine-owned resource and command abstractions with explicit destruction. The null backend enables headless parsing, scene construction, animation, and tests without a browser GPU.

Preserve the abstraction; improve how the active device is owned and acquired so constructors do not depend on invisible global installation order.

### Runtime/tooling split

`src/cleoCore.ts` represents the published runtime while `src/cleo.ts` adds importers, compilation, and tooling. Optional features can be packaged separately and published builds avoid tool-only dependencies. Keep this boundary and strengthen it with explicit package entry points and API reports.

### Optional feature microkernel

`src/core/features/registry.ts` lets features register node parsers, node classifications, factories, and script API names without the core importing feature implementations. Null feature subsystems let callers invoke a stable surface without feature checks spread throughout rendering.

Preserve the model but make it typed and engine-scoped. Current risks include string factory names, `any` factories, global mutable installation/restriction state, silent duplicate installs, missing dependency validation, and no feature lifecycle/uninstall contract.

### Explicit resource disposal

The engine regularly destroys GPU resources, WASM/native allocations, workers, audio graphs, listeners, and object URLs. Preserve this explicit ownership style. Standardize terminology:

- `dispose()` for high-level composite objects;
- `destroy()` for GPU/native handles;
- `close()` for transports and sessions;
- `release()` for relinquishing ownership without necessarily destroying.

All should be idempotent and covered by repeated-call tests.

### Behavior-oriented tests

The suite contains backend contracts, deterministic numerical checks, resource teardown checks, asset round trips, randomized geometry/occlusion validation, shader checks, and headless runtime tests. Preserve these as architectural assets while reorganizing execution by purpose and cost.

## Architectural pressure points

### Central god objects

At audit time, approximate sizes were:

- `core/scene/scene.ts`: 2,381 lines, 82 imports;
- `core/scene/nodes/node.ts`: 3,032 lines;
- `graphics/renderer.ts`: 4,155 lines, 114 imports;
- `physics/physicsSystem.ts`: 2,255 lines.

The concern is not line count alone. These types combine many reasons to change.

Suggested internal collaborators, retaining the public facades:

```text
Scene
├── SceneGraph
├── SceneLifecycle
├── SceneIndex
├── SceneScheduler
├── SceneEvents
├── SceneServices
└── SceneRuntimeRules

Renderer
├── RenderDeviceHost
├── FramePipeline
├── RenderResources
├── RenderFeatures
├── CaptureService
└── RenderDiagnostics
```

Do not merely split files. Move ownership and invariants into cohesive collaborators.

### Globals and service location

The engine uses global/singleton installation for the active engine, input, graphics device, feature registry, model importer, script transpiler/module registration, and other facilities. This hides dependencies, makes construction order significant, complicates rollback/tests, and prevents safe engine isolation.

Introduce an engine-owned context at composition boundaries:

```ts
interface EngineContext {
    readonly device: RenderDevice;
    readonly input: InputSystem;
    readonly features: FeatureSet;
    readonly scripts: ScriptRuntime;
    readonly assets: AssetServices;
    readonly events: EngineEvents;
}
```

Migration should be incremental: wrap existing globals, create a context in `CleoEngine`, inject narrow services into new code, let legacy access delegate temporarily, and remove globals subsystem by subsystem.

### Cyclic rendering collaboration

`graphics/render/subsystems.ts` explicitly provides a shared handle because lighting, sky, shadows, foliage, clouds, GI, and related passes need one another after construction. This is clearer than hidden imports but still creates dense peer coupling and temporal initialization rules.

Gradually move frame interactions toward declared inputs/outputs in a frame context or render graph. Persistent systems may remain objects, but passes should consume resources and frame data rather than reaching deeply into sibling implementations.

### Opaque draw ordering and forward overdraw

The main deferred geometry pass already uses a sensible hybrid opaque sort: program first, material second, and front-to-back depth buckets within each state-compatible group (`graphics/shaderOptimizer/drawSort.ts`). It writes depth with `less-equal`, and eligible no-discard PBR variants retain early-Z rejection. Preserve this state-change/overdraw trade-off rather than assuming a global front-to-back sort will always be faster.

Both opaque paths in ForwardPass (`src/graphics/render/forwardPass.ts`) still submit regular models in scene order. The deferred overlay collects Blinn-Phong, Cel and custom materials in `opaqueForwardQueue`. The forward-only path collects `opaqueDrawQueue`, then appends selected nodes even when transparent. Preserve that selected tail and its culling exception when sorting the regular opaque prefix.

Apply DrawSortKeys (`src/graphics/shaderOptimizer/drawSort.ts`) at the two opaque collection sites. The shared `_runForwardQueue()` also submits transparent runs. Extract the final shader selection from `renderModel` so the sort accounts for skinning, parallax and extras. Reuse sort records and keep submesh order intact. Test the submitted order, including equal depth buckets.

Measure deferred instancing separately. GeometryPass (`src/graphics/render/geometryPass.ts`) submits mesh/material groups in first-seen order after the sorted list. Even a group with one member bypasses the sort. Compare a nearest-depth key per group with the current order while preserving batches. Consider spatial partitioning only if large overlapping groups remain expensive.

Verification should cover:

- forward opaque models sort by program, material, then near-to-far depth;
- selected shader/material keys exactly match what the draw uses;
- selected nodes and scene highlights keep their appearance, including selected transparent models;
- point clouds still write depth before the forward depth snapshot, and glass, smoke and Gaussian splats retain their existing transparent ordering and refraction copies;
- deferred custom materials retain their required first-drawn correctness rule;
- instanced groups remain batched and can be ordered near-to-far between groups;
- compare CPU queue time, pipeline/material changes, draw count and GPU pass time on WebGL2 and WebGPU with the same camera path, first with heavy overlap and then with many materials and little overlap. Record the device and keep the change only where measurements justify it.

### Feature contracts derived from implementations

Several feature contracts use `Pick<ConcreteClass, ...>`. Prefer explicit, consumer-owned ports. This follows dependency inversion, keeps implementation changes from drifting the boundary, and produces clearer null implementations/test doubles.

### Overloaded Node inheritance

Keep nodes as named, serializable authored identities; do not pursue a disruptive full ECS rewrite. Move runtime capabilities toward composition and capability interfaces. A node can remain the facade while model residency, render proxies, morph state, physics attachment, and other runtime responsibilities live in owned components/services.

### Overlapping communication mechanisms

The engine combines direct calls, node capture/bubble events, global/channel events, change events, subjects, callbacks, and script hooks. Define a taxonomy:

1. Domain events: simulated gameplay occurrences.
2. State notifications: value/editor-dirty observation.
3. Infrastructure signals: device loss, feature changes, loading progress.

Each category should have a preferred mechanism and documented delivery, error, pause, and lifetime semantics.

### Serialization coupled to runtime classes

Move toward an explicit pipeline:

```text
Serialized document
→ versioned migration
→ canonical scene data
→ runtime graph construction
```

All legacy repair should occur before runtime construction. Runtime code should not branch on historical field names. Migrations should be idempotent and covered by golden fixtures.

### Broad public API surface

Classify exports into stable script API, embedding API, tooling API, experimental API, and internal implementation. Prefer separate package entry points (`cleo`, `cleo/runtime`, `cleo/decorators`, `cleo/tools`, `cleo/experimental`) and generated API reports over one very broad barrel plus annotations alone.

## System-design direction

The target is a better-structured modular monolith, not microservices, a full ECS, or a total functional rewrite:

```text
Public API / Embedding
          |
      CleoEngine
   composition root
          |
 ┌────────┼─────────┬──────────┐
 Scene   Rendering  Physics    Audio
 domain  application port      service
   |         |         |
 Nodes    RHI port   PAL port
   |       /    \    /  |  \
Features WebGL WebGPU C R  J
```

Cross-cutting services should be explicit and engine-owned. Each scene should have a child resource scope. Destroying that scope should release scene listeners, timers, GPU auxiliaries, physics bodies, and feature services. This could unify much of the existing manual cleanup behavior.

## Software methodology recommendations

### Evolutionary architecture with fitness functions

Continue incremental, behavior-driven development, but enforce architectural constraints automatically:

- core cannot import optional feature implementations;
- physics outside adapters cannot import backend libraries;
- rendering outside the RHI cannot use native WebGL/WebGPU types;
- runtime entry points cannot import tooling;
- no new mutable global singleton without an explicit exception;
- subsystem dependency cycles must not increase;
- public API changes require a reviewed report;
- central types should not gain new responsibilities without extraction;
- fast-test runtime stays within a budget.

### Architecture Decision Records

Record consequential decisions for:

- scene graph versus hybrid components;
- service-locator migration;
- feature module lifecycle;
- render graph responsibilities;
- engine lifecycle semantics;
- serialization boundary;
- deterministic simulation policy;
- public API stability.

Each ADR should contain context, decision, alternatives, consequences, and migration strategy.

### Selective SOLID application

- Single Responsibility: most needed in Scene, Node, Renderer, and PhysicsSystem.
- Open/Closed: already strong in feature modules and backend ports.
- Liskov Substitution: maintain physics/RHI contract suites across implementations.
- Interface Segregation: split large backend and feature surfaces into consumer-oriented ports.
- Dependency Inversion: preserve backend abstractions; improve global services and concrete-derived feature interfaces.

### Command/query separation without full CQRS

Separate mutation from observation in scenes and physics where useful. This clarifies frame-phase rules, worker mirroring, deterministic replay, and deferred collection changes. Avoid adopting full infrastructure-heavy CQRS.

### Explicit frame phases

Capture the current order in CleoEngine._tick (`src/core/engine.ts`) with a test before extracting phases. The worker handoff and the host callback are observable ordering constraints.

```text
Time scaling → input beginFrame → physics update (unpaused)
→ scene update (with scene) → physics endFrame (with scene, unpaused)
→ optional render → engine onUpdate
```

Trace deferred events inside the scene update separately. Compare live, paused, detached and headless stepping. Document the scaled and unscaled clocks before proposing a fixed simulation tick or changing callback order.

### Deterministic development policy

Formalize existing good practices:

- fixed simulation clock;
- seeded randomness;
- stable iteration ordering;
- no wall-clock access below the engine boundary;
- deterministic command ordering;
- golden traces for critical simulations;
- replay comparisons between worker and inline execution.

### Test suite classification

Divide tests into:

- unit: pure math, parsing, and state transitions;
- contract: PAL, RHI, and feature ports;
- component: Scene, Renderer, and PhysicsSystem with fakes;
- integration: real backends, workers, filesystem, project folders;
- numerical: convergence and physical plausibility;
- end-to-end: published/headless application boot.

Use property-based testing for serialization round trips, tree operations, event mutation, geometry invariants, descriptor normalization, and migration idempotency. Use mutation testing selectively for lifecycle transitions, save/load validation, event propagation, and feature ordering.

## Work plan

### First change | Engine lifecycle

Implemented 2026-12-17. [Engine lifecycle tests](../../tests/engineLifecycle.test.ts) cover the five findings above. The acceptance cases below remain regression requirements. Shutdown is terminal and disposes the attached scene. Initialization failures permit retry.

| Original items | Work | Acceptance test |
| --- | --- | --- |
| 1, 6 | Define whether shutdown permits restart, who owns a released scene and what final disposal frees. Document the retry policy. | Cover shutdown before a scene exists, after release, during startup and twice in a row. Verify the chosen restart behavior. |
| 2, 5 | Share in-flight engine initialization. Track acquired resources and unwind on failure or cancellation. | Overlap two calls and `run()`. Each stage executes once. Inject failure after input setup and during physics setup. No abandoned listener, worker or late startup survives. |
| 3, 4 | Give the loop one owner, invalidate stale callbacks and model scene absence explicitly. Review the public `scene` getter for compatibility. | Repeated `run()` leaves one pending frame. After shutdown, invoke a saved callback and resolve any pending initialization. Neither can tick or reschedule. Detached and headless stepping still work. |

Keep engine stepping (`tests/engineStepFrame.test.ts`), project reset (`tests/engineProjectReset.test.ts`) and renderer startup (`tests/rendererInitialize.test.ts`) green. Final disposal must release owned listeners, workers and GPU resources.

### Next changes | Independent work

| Original items | Status | Next deliverable |
| --- | --- | --- |
| 7, 21 | Partial cleanup exists | Map engine, scene and asset ownership. Exercise scene A → B → release with a pending preload, a live-data subscription and scan uploads. Verify stale callbacks cannot mutate B, shared assets survive, and final teardown returns counts to baseline. Introduce narrow service dependencies where ownership is ambiguous. |
| 15 | Both forward queues open | Implement and benchmark [opaque sorting](#opaque-draw-ordering-and-forward-overdraw) separately from the deferred instancing experiment. Test both pipeline modes before measuring. |
| 8, 9 | Backend projects exist | Compare single-worker and normal concurrency timings. Separate numerical and filesystem suites from fast tests. Preserve the existing backend matrix and check the combined test inventory before changing CI. |
| 16, 17 | Cleanup open | Remove verified unused imports and private state in small batches. Run affected tests and typecheck after each batch. Introduce unused-local enforcement first. |
| 18, 20 | API decisions open | Address the two throwing `AnimatedModel` factories. Snapshot the current script and embedding declarations before changing exports. Verify the full engine and published runtime separately. |

### Follow-up changes | Architecture and compatibility

| Original items | Existing foundation | Next deliverable |
| --- | --- | --- |
| 10, 12 | Registry, catalog and null subsystems | Type one factory end to end, including its absent-feature implementation. Cover duplicate names and dependency cycles. Retain the runtime import boundary. |
| 11, 13 | Scene indexes, render passes and shared frame stepping | Pin the [frame order](#explicit-frame-phases) and event delivery rules in tests. Extract one responsibility at a time from Scene, Renderer or PhysicsSystem behind its existing facade. |
| 14 | Start Point migration and shared property paths | Add load → save → reload fixtures for legacy names, node references and data bindings. Require stable IDs and idempotent migrations before moving conversion logic. |
| 19 | Runtime barrel, feature and physics boundary tests | Extend the checks to the new optional modules and review public API changes. Record lifecycle and feature ownership decisions in short architecture decision records. |

### Conditional work

- **22 and 23** — Move a render dependency into the graph or a node capability into a collaborator when a concrete change exposes duplicated state or ordering problems. Preserve public node identities and saved data.
- **24** — Pilot command replay on one repeatable simulation after frame ordering is covered. Compare worker and inline traces under the same inputs.
- **25** — Revisit isolated concurrent engines if an embedding use case requires them. First verify that sequential engine creation and disposal leave no state behind.

## Data-bound content

Direction for content a running application reads from outside, recorded 2026-12-16:

- **Streaming through data bindings, not node fields.** Do not add a streaming source for models, point clouds and
  Gaussian splats directly into the nodes themselves. Use the Data Binding nodes and the data sources configured in the
  project. Make a scripting API so this works correctly between a Data Binding node and its parent.
- **More bindable assets.** Add data binding to Volume Scans, sounds and sprites as well, each with its own asset to be
  bound.
- **Processing in the binding's script.** A Data Binding node's script holds the code that processes incoming data into
  the corresponding model: what to do with models with or without materials, with textures, and so on.
- **Animated volume scans.** Some volume scan data is produced to be animated. When more scans are available in the
  properties selector, add a toggle to animate between these scans, instead of only selecting which one to render.

Current state: the URL source on Point Cloud, Gaussian Splats and Model nodes (`contentSource`, `contentUrl`,
`showWhileStreaming`; merged into development as 9b48a710) is the node-field approach the first point moves away from.

## Revalidation

The review confirmed the lifecycle and draw-order findings by source inspection. Only the water and sun-disc suites returned results before the focused run was stopped. The unused-code scan was also stopped before completion. The earlier diagnostic count remains historical. The other linked suites document existing coverage and need a fresh run before implementation.

Before starting a change, inspect the current diff for its files and confirm the finding with a focused test. Run `npm run typecheck` and the affected engine suites. Use `npm run test:engine` for the broader engine and backend check before integration. Record measurements, remaining gaps and any change to public behavior here as each item closes.

