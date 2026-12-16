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
| `third-person-fine-motion` | Third Person Fine Motion | Third Person |
| `viewer-core` | Viewer Core (a kit) | |
| `orbit-camera` | Orbit Camera | Viewer Core |
| `fly-camera` | Fly Camera | Viewer Core |
| `map-camera` | Map Camera | Viewer Core |
| `walkthrough` | Walkthrough | Viewer Core |
| `inspector` | Inspector | Viewer Core |
| `viewpoints` | Viewpoints | Viewer Core |
| `hotspots` | Hotspots | Viewer Core |
| `measure` | Measure | Viewer Core |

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

One kit asset is the exception: a prefab may add clips to a skeleton a kit installed (Third Person Fine Motion plays
its own captures on Third Person's mannequin). Link them to the skeleton in the prefab's project as usual; the
packer carries them and records the link (`rigLinks` in its manifest), and installing the prefab links them to the
project's copy of that skeleton again. The same goes for a posture the skeleton gives clips from the prefab's own
source skeletons (its Retargeting section's **Posture**): the pose goes with the prefab and the installer sets it
again. Linking clips or postures is no edit of the skeleton: an update of the kit replaces it and keeps the clips and
postures linked to it that are not the kit's own (other prefabs', and those linked in the project).

## Binary data

Models, textures and sounds are not in git: each folder's `.gitignore` leaves them out, and its `data.lock.json` lists
them by content hash, in packs on the `prefab-data` release (the same scheme as `examples/`, `tools/examples/data.mjs`).

```
npm run prefabs:fetch           # download what the folders' locks list (CI does this before packing)
npm run prefabs:lock            # after editing a prefab in Studio: record its data, list the packs to upload
npm run prefabs:check           # every locked file is here (or, with -- --remote, on the release)
npm run prefabs:publish <slug>  # upload a folder's new data packs (the maintainer's step)
```

## On the dev server

A dev Studio (`npm run studio:dev`, `npm run desktop:dev`, `npm run dev:all`) lists this checkout's prefabs, the way
its Examples tab lists the example folders: nothing is downloaded, and nothing has to be uploaded first.

- As the dev server starts, it brings the local catalogue (`applications/studio/public/prefabs/`, gitignored) up to
  these folders in the background (`tools/ensurePrefabs.mjs`). Only a prefab whose folder, docs page or packing tools
  changed is packed again; each pack's stamp is kept beside the catalogue (`.stamps.json`, `tools/prefabs/local.mjs`).
  Packing runs Studio's own packer and takes minutes, so the server does not wait for it: the Prefabs tab lists a new
  pack on its next search (a dev Studio reads the catalogue afresh each time it lists it).
- After editing a prefab in desktop Studio while the dev server runs, `npm run prefabs:local` packs what changed.
- A folder whose data has not been fetched is left out, with a hint: `npm run prefabs:fetch`.
- `CLEO_LOCAL_PREFABS=0` starts the dev server without the check; `CLEO_PREFABS_REQUIRED=1` makes a failed pack an
  error of `prefabs:local`.

Installing from the tab works as it will for users: the kits a prefab builds on come along, and a dropped player
becomes a Start Point. Try a prefab in a scratch project rather than in the prefab's own folder.

## Packing and publishing

```
npm run prefabs:local           # what changed, into the local catalogue alone (what the dev server runs)
npm run prefabs:pack            # every prefab, into build/prefabs-release/ and the local catalogue
npm run prefabs:pack first-person   # one again, in place; the others kept
npm run prefabs:release -- --publish   # CI's job (release.yml): the rolling `prefabs` release
```

A pack is named by its content: a prefab that did not change keeps its file. Bump a prefab's `version` when it changes
in a way projects that have it should be offered (an install skips a version the project already has).
