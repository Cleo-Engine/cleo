# Public API classes and change review

Accepted 2026-12-17 for the [independent API work](engine-architecture-plan.md#cleanup-and-api-16-18-20).

## Context

`cleo` exports about 3,000 names: scripts, embedding hosts, Studio and the published player all import from it. Nothing recorded which of those names are promises and which are plumbing, so any export could change in any release without anyone noticing.

## Decision

[tools/apiReport.mjs](../../tools/apiReport.mjs) writes [tests/api/publicApi.json](../../tests/api/publicApi.json). It lists every export of `cleo`, `cleo/cleoCore` and `cleo/decorators` with its kind and one of these classes:

| Class | Meaning | Guarantee |
| --- | --- | --- |
| runtime | Exported by `cleoCore`: what a published application carries and its scripts import | Removing or changing it requires a documented breaking release. Deprecate first. |
| feature | An optional feature's API, present when the feature is installed | As runtime, for as long as the feature exists |
| tooling | The full engine only: importers, the script compiler, Studio's helpers | May change with Studio. Not for scripts in a published application. |
| experimental | Tagged `@experimental` | May change or disappear in any release |
| internal | Tagged `@internal`, stripped from the declarations | None. Scripts never see it. |

`publicApi.test.ts` compares the values each entry point exports at runtime with the report. `npm run api:check` compares types too. An API change therefore comes with a diff to `publicApi.json` that a reviewer reads. Run `npm run api:report` to accept it.

## Alternatives

Separate package entry points (`cleo/runtime`, `cleo/tools`, `cleo/experimental`) would let the import path state the class. They change every import in Studio, the player and existing scripts. Recording the classes comes first. Package subpaths can follow once the report shows stable boundaries, verified against decorators, script resolution and published boot.

API Extractor-style signature reports would also catch signature changes. They would add a large generated file and a new tool. The current report catches additions, removals and reclassification. Signatures remain covered by the declaration build and the consumer typechecks.

## Consequences

- Tag a new export `@experimental` until it has been used by a real project.
- `AnimatedModel.fromPath` and `fromFile` no longer throw "not yet implemented". They read through the installed model importer and reject in a build without one, as `Model.fromPath` does.
- `Renderer.forwardOpaqueSort` and `Renderer.instanceGroupDepthSort` are experimental until measured.
