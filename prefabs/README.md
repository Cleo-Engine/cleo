# Prefabs

Cleo's own prefabs, the ones Studio's **Prefabs** tab lists (the Cleo Prefabs addon, `applications/studio/src/addons/cleoPrefabs`).
Each folder here is a Cleo project: open it in the desktop app (Project ▸ Open Folder…) and edit it there, like an
example. Its prefab is what it keeps under `Assets/Prefabs/<Name>/`; the rest (a scene with a floor to try it on) is
for its author.

| Folder | Prefab | Builds on |
|---|---|---|
| `gameplay-core` | Gameplay Core (a kit) | |
| `first-person` | First Person | Gameplay Core |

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

## Packing and publishing

```
npm run prefabs:pack            # every prefab, into build/prefabs-release/ and applications/studio/public/prefabs/
npm run prefabs:pack first-person
npm run prefabs:release -- --publish   # CI's job (release.yml): the rolling `prefabs` release
```

The dev server serves `public/prefabs/`, so the Prefabs tab of a Studio run with `npm run studio:dev` shows what was
last packed. A pack is named by its content: a prefab that did not change keeps its file. Bump a prefab's `version`
when it changes in a way projects that have it should be offered.
