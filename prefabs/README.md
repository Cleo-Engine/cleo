# Prefabs

Cleo's own prefabs, the ones Studio's **Prefabs** tab lists (the Cleo Prefabs addon, `applications/studio/src/addons/cleoPrefabs`).
Each folder here is a Cleo project: open it in the desktop app (Project ▸ Open Folder…) and edit it there, like an
example. Its prefab is what it keeps under `Assets/Prefabs/<Name>/`; the rest (a scene with a floor to try it on) is
for its author.

| Folder | Prefab | Builds on |
|---|---|---|
| `gameplay-core` | Gameplay Core (a kit) | |
| `shooter-core` | Shooter Core (a kit) | Gameplay Core |
| `first-person` | First Person | Gameplay Core |
| `first-person-shooter` | First Person Shooter | First Person, Shooter Core |
| `third-person` | Third Person | Gameplay Core |
| `third-person-shooter` | Third Person Shooter | Third Person, Shooter Core |

Beside the project, each folder holds:

- `prefab.json`: what the packer cannot work out (`applications/studio/src/features/prefabs/pack.ts` `PrefabDraft`):
  its id and version, name and summary, the templates it offers and how each is placed, the folders a kit carries
  whole (`include`), its controls, the art it credits, its place in the tab (`order`) and its docs page
  (`docsPage`, under `docs/`, packed as its README).
- `thumbnail.png`: its card's picture, when it has one.

## A prefab built on a kit

A prefab that uses a kit (First Person uses Gameplay Core) has the kit installed in its project the way a user gets
it: from the Prefabs tab, or the agent's `asset_import {source:{from:"cleo-prefabs", kind:"prefab", id:"cleo.gameplay-core"}}`
against a Studio that serves the local catalogue. Installed assets carry the kit's stamp, so packing leaves them out and
names the kit as a requirement instead. Change a kit in its own folder, never in a prefab that installed it.

## Binary data

Models, textures and sounds are not in git: each folder's `.gitignore` leaves them out, and its `data.lock.json` lists
them by content hash, in packs on the `prefab-data` release (the same scheme as `examples/`, `tools/examples/data.mjs`).

```
npm run prefabs:fetch           # download what the folders' locks list (CI does this before packing)
npm run prefabs:lock            # after editing a prefab in Studio: record its data, list the packs to upload
npm run prefabs:check           # every locked file is here (or, with -- --remote, on the release)
npm run prefabs:publish <slug>  # upload a folder's new data packs (the maintainer's step)
```

## Packing and publishing

```
npm run prefabs:pack            # every prefab, into build/prefabs-release/ and applications/studio/public/prefabs/
npm run prefabs:pack first-person
npm run prefabs:release -- --publish   # CI's job (release.yml): the rolling `prefabs` release
```

The dev server serves `public/prefabs/`, so the Prefabs tab of a Studio run with `npm run studio:dev` shows what was
last packed. A pack is named by its content: a prefab that did not change keeps its file. Bump a prefab's `version`
when it changes in a way projects that have it should be offered.
