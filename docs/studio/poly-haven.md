# Poly Haven

The Poly Haven addon *(experimental)* brings [Poly Haven](https://polyhaven.com)'s free models, materials and HDRI skies
into Studio as an [asset source](asset-sources.md). Its **Poly Haven** dock tab browses the library, and dragging a
card onto the viewport or the Assets explorer downloads, imports and places it. It is an Editor addon, off until a
project turns it on in Project ▸ Addons or the new-project dialog.

Every Poly Haven asset is CC0: free for any use, commercial included, with no credit required (though Poly Haven
appreciates it). The tab always shows "Powered by Poly Haven", as Poly Haven's API terms ask of software that shows its
assets.

## The Poly Haven tab

Poly Haven's catalogue in a dock tab beside the Logger and Assets: models, materials (Poly Haven's textures) and HDRI
skies. See [The browser](asset-sources.md#the-browser) for its controls. A first look at a kind reads Poly Haven's whole
catalogue of that kind once, so searching and sorting it after that cost no requests. A search with words is also
ranked by Poly Haven's own search, which knows what the words mean.

The tab shows only while the project has the addon on, and hides while an application plays and in Options mode, like the
Logger.

## What each kind becomes

- **Models** — Poly Haven's glTF at the chosen resolution, with its textures, through the model import wizard. Poly
  Haven's models are made at their real size, in metres, so **Normalize size** starts off.
- **Materials** — a PBR material asset. It uses the colour map, the OpenGL normal map, the packed `arm` map
  (ambient occlusion, roughness and metalness, which the engine reads as its ORM map) and the height map as parallax.
  The size Poly Haven gives for one repeat sets the material's box projection, so it tiles at its real size.
- **HDRIs** — the `.hdr` panorama, cut into a Skybox's six faces, and made a 2:1 panorama texture beside them
  (`<name> <resolution> panorama`). Dropped on the viewport, the faces become the scene's sky and environment map. The
  panorama is what a Skybox's **Panorama** shows (the scene then saves its id alone, not six images), and what a Data
  Binding under a Skybox names to change the sky while the application runs. HDRIs larger than 8K are not offered.

## Settings

The addon remembers one thing per project, with the project's other addon settings, so it travels with it.

| Setting | What it does |
|---|---|
| **Resolution** | The resolution a download of each kind starts on: the last one picked in a detail pane. A new project starts on 1K models, 2K materials and 2K skies. |

## Network

The addon talks to `api.polyhaven.com` for the catalogue, `cdn.polyhaven.com` for the card images and
`dl.polyhaven.org` for the files. Poly Haven asks that the software calling its API names itself. On the web that is
Studio's address, which the browser sends with every request. The desktop app adds a `CleoEngine/<version>` user
agent to its requests to Poly Haven. No account or key is needed.
