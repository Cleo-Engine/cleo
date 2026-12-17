# Scene document normalization

Accepted 2026-12-17 for [architecture milestone 4](engine-architecture-plan.md#canonical-scene-data).

## Context

Scene documents written by older versions still load: Player Spawn nodes, physics properties stored on the body instead of collider and trigger children, and the old occluder box. These repairs used to live inside the node constructors that `parseNodeJson` dispatches to. A synchronous load, a sliced load and a directly constructed subtree each reached them differently, and a feature's own migrations ran only on some of those paths.

## Decision

- **One step before construction.** [normalizeNodeJson](../../src/core/scene/normalizeNodeJson.ts) converts one node immediately before it is built. `Scene.parse`, `parseSliced` and direct subtree construction all call it. A wrapper the step introduces sends its children through the same dispatch, so no load walks the tree a second time, and a sliced load stays cancellable between nodes.
- **Revisions stay inside the engine.** `NODE_REVISION` sets the internal migration level. Documents and subtrees enter at level zero. The saved shape stays `{ scene, textures }`, with no version field, so existing files, hosts and tools read and write exactly what they did before.
- **Migrations are idempotent.** A subtree that has already been repaired can go through the step again without changing. Normalizing twice equals normalizing once.
- **Feature migrations run only for live features.** A feature registers a `migrate` beside its node parser. A restricted or omitted feature contributes no migration, and its nodes load as they did before.
- **IDs and references are preserved.** Node IDs, node references and property paths survive normalization, so saved links and bindings keep their targets.

## Alternatives

A persisted document version would let a loader skip work and refuse files newer than itself. It would also change the file format for every host, tool and example at once, and documents without the field would still need today's detection. Keeping detection in one place gives the same guarantees without a format change. A version field can be added later without changing the normalization step.

Repairing documents in a separate pass before parsing would walk the whole tree again and break sliced loading's per-node cancellation.

## Consequences

- A save after a load writes the canonical shape. Load → save → reload → save is stable, and sync and sliced loads produce the same graph. See [sceneNormalization.test.ts](../../tests/sceneNormalization.test.ts), `startPoint` and `sceneParseSliced`.
- A new legacy repair goes in `normalizeNodeJson` or a feature's `migrate`, never in a node constructor. Raise `NODE_REVISION` only when a caller needs to state that its input is already canonical.
- The retired streaming fields (`contentSource`, `contentUrl` and related) are excluded. [Milestone 5](engine-architecture-plan.md#5-data-bound-assets-in-a-later-release) removed them without conversion: a reader ignores them and a writer never emits them.
