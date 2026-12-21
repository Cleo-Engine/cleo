# Engine startup, scene ownership and shutdown

Accepted 2026-12-17 for [architecture milestone 1](engine-architecture-plan.md#1-lifecycle-and-public-scene-type).

## Context

Studio keeps one engine across projects. A dedicated host steps a headless engine. Both can have periods without a scene. Startup spans device acquisition, shader preparation, host callbacks and physics loading. A readiness flag alone allowed multiple callers to start separate loops and late work to outlive the engine.

## Decision

| Operation | Contract |
| --- | --- |
| `initialize(options)` | Overlapping callers get the same promise. The first caller supplies progress options. On failure the promise rejects after rollback. Retry on the same engine. Successful startup clears `initializeError`. |
| `run()` | Starts once, implicitly initializing if needed. A failed attempt drops its run request. Call `run()` again to retry and run. |
| `detachLoop()`, `attachLoop()` | Invalidate the old callback before cancelling its handle. Reattachment can start a fresh chain on a ready graphical engine. Headless engines always use `stepFrame()`. |
| `setScene(scene)` | The host retains the outgoing scene and disposes it when finished. The newly attached scene will be disposed if still attached at shutdown. |
| `releaseScene()` | Return the scene to the host, keep the engine and loop available, and expose `undefined` through `engine.scene`. |
| `shutdown()` | Close immediately and idempotently. A running frame finishes its current callback before destruction. Cancel startup and the loop, dispose the attached scene, then release engine resources. |

After shutdown, initialization and physics replacement reject, installing a scene throws and frame entry points do nothing. A failed physics world construction reaches the caller. The existing fallback for an unavailable backend library still applies.

## Resource ownership

- Switching to a different scene ends the old attachment. The engine cancels unfinished preloads and ignores late progress and worker replies. Completed preloads remain available until entry, eviction, host replacement, project release or shutdown.
- `Data.on` and `Data.hold` return manual release functions. Switching scenes, releasing the project or shutting down also releases them. Subscribe again when reattaching a retained scene. Direct hub subscriptions last until manual removal or hub disposal. The latest source state survives a view switch, while queued readings from the previous attachment expire.
- Reattaching a retained scene creates a fresh attachment. Narrow `scene.physics` and `scene.ai` on detached scenes. The scene owns its graph, timers, voices and scan consumers until disposal. A cancelled sliced parse releases its unfinished graph while the host still owns the scene.
- Shared payload reads belong to the asset cache. Disposing one scene invalidates its consumer without interrupting other readers. Project release still clears renderer uploads.

## Optional features

The player stages its modules, restrictions and absent names before constructing the engine. The engine adopts that configuration, including live data already received from the embedding page. Shutdown releases services and config subscriptions and drops the script export and node kind caches. A subsequent full-barrel boot starts with all built-in definitions. A published player installs its own subset for each boot.

Use `install` to declare parsers, kinds and factories. Start services in `activate` and return their cleanup. The registry validates the entire dependency graph and all names before activation. An optional peer may be absent. Reinstalling the same module is harmless. A distinct module with the same ID, duplicate parser or factory, or dependency cycle rejects the batch.

For precipitation, use `featureFactory('precipitation')` and let TypeScript infer the scene contract. The explicit signature overload remains available for the engine's other existing factory keys. Custom keys can still use the inferred lookup form.

## Frame and event order

Input begins with the unscaled delta. Live frames clamp the delta and record timing statistics. Manual frames use the supplied delta. Unpaused frames advance physics and application time even without a scene. A bound scene updates while paused too.

| Work | Delivery |
| --- | --- |
| Scheduled callbacks | Before node updates. Each node's process mode controls whether its clock advances. A repeat fires at most once per update and carries excess time forward. Despawn cancels it. An autoload transfer preserves the remaining time and cancellation handle. |
| Gameplay events | Deferred gameplay and animation events flush during started, unpaused play, after node callbacks and before 2D physics, cameras and late updates. Listener failures are isolated by the gameplay channel. |
| State notifications | The final scene flush delivers deferred engine and UI notifications even while paused. A failed deferred dispatch is reported and the queue continues. |
| Infrastructure signals | Startup cancellation, attachment release and shutdown take effect independently of event delivery. A worker result from a previous scene is discarded by its epoch. |

After an unpaused scene update, the engine sends physics the next time scale. A draw requires a renderer, an attached scene and rendering enabled. The engine update hook runs before input ends. See [frame traces](../../tests/framePhases.test.ts), [manual stepping](../../tests/engineStepFrame.test.ts) and [timer transfers](../../tests/sceneScheduler.test.ts).

## Alternatives and consequences

Restartable shutdown would require reconstructing a device, world and scene graph after their native resources have been destroyed. Studio's existing release path already covers reuse. Host-only scene disposal would leave the last active scene and its event subscriptions dependent on every host remembering an extra call. Terminal shutdown gives the common case one cleanup operation.

On a graphical retry the engine creates a fresh renderer with the same configuration, canvas and viewport. Obtain the renderer after successful initialization. Reapply direct renderer customizations and clean up host-owned effects of failed hooks. Arbitrary host promises may finish after cancellation. The engine ignores their results. Hooks must guard their own asynchronous side effects.

## Migration

- Narrow `engine.scene` before using it. Capture the intended scene before an await or timeout and check identity again before mutating it.
- Use `releaseScene()` before closing an engine if the host needs to manage the graph separately. Dispose any discarded scenes while their device is available. GPU resources are tied to their original device.
- Stop external tickers before shutdown. A new session gets a new engine. Simultaneous engines still share process-wide services and are outside this contract.

The executable examples are in [engineLifecycle.test.ts](../../tests/engineLifecycle.test.ts) and [hostRuntimeLifecycle.test.ts](../../applications/host/tests/hostRuntimeLifecycle.test.ts).
