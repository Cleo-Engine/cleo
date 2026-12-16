# ambientCG

The ambientCG addon *(experimental)* brings [ambientCG](https://ambientcg.com)'s free materials, HDRI skies and models
into Studio as an [asset source](asset-sources.md). Its **ambientCG** dock tab browses the library, and dragging a card
onto the viewport or the Assets explorer downloads, imports and places it. It is an Editor addon, off until a project
turns it on in Project ▸ Addons or the new-project dialog.

Every ambientCG asset is CC0: free for any use, commercial included, with no credit required. The tab shows the credit
ambientCG suggests, "Created using resources from ambientCG", and the project's [credits](publishing.md#credits) list
what was downloaded.

## Desktop app only

The addon works in the Cleo desktop app. ambientCG's servers do not allow web pages to read them (they send no CORS
headers), so Studio in a browser cannot reach them, and the tab says so there, with a link to this page. Card images
are the exception, but a tab with nothing to download is no use, so the browser stays off.

In the desktop app, the app makes ambientCG's requests itself, only to `ambientcg.com` and its download server
`acg-download.struffelproductions.com`, only over https, never to an address on your own network, and without your
cookies. See [Network](#network).

## The ambientCG tab

ambientCG's catalogue in a dock tab beside the Logger and Assets: materials, HDRI skies and models. See
[The browser](asset-sources.md#the-browser) for its controls. ambientCG searches and sorts on its side, a page of 60
cards at a time, so the count is ambientCG's own. The orders are ambientCG's: **Popular** (its default, also with a
search), **Most downloaded**, **Newest** and **Name**. A category is one of ambientCG's, such as Bricks, Day Sky HDRI or
3D Bread, with its number of assets.

The tab shows only while the project has the addon on, and hides while an application plays and in Options mode, like the
Logger.

## Variants

Each ambientCG download is a ZIP of one variant, and the detail pane lists them with their sizes.

| Kind | Variants | A new project starts on |
|---|---|---|
| Materials | 1K, 2K, 4K or 8K, as JPG or PNG images | 2K JPG |
| HDRIs | 1K, 2K, 4K or 8K wide. 12K and 16K are not offered | 2K |
| Models | Low, standard or high detail, with 1K, 2K or 4K textures as JPG or PNG | Standard detail, 1K JPG |

PNG maps lose nothing to compression; JPG is enough for most surfaces. Which download is smaller depends on the asset,
so compare the sizes in the list. The choice is remembered per kind in the project. When an asset lacks the variant asked for, the nearest one is downloaded: the same format and detail
at the closest resolution first.

## What each kind becomes

- **Materials** — a PBR material asset over the ZIP's maps: colour, the OpenGL normal map (the DirectX one is left
  out), roughness, metalness, ambient occlusion and the height map as parallax. A material that has them adds its
  emission map, which makes it glow in the map's colours, and its opacity map, which cuts the surface away where the
  map is dark. When ambientCG gives the size one repeat covers (Bricks 076 C: 2 × 2 m), the material is box-projected
  at that size; otherwise it keeps the mesh's own uv.
- **HDRIs** — the OpenEXR panorama (`_HDR.exr`), cut into a Skybox's six faces. It becomes the scene's sky and
  environment map. The tonemapped JPG preview in the ZIP is not used.
- **Models** — the OBJ with its material file and textures, through the model import wizard. ambientCG's models are
  made at their real size, in metres, so **Normalize size** starts off. The material file names its roughness map in
  a way Studio does not read, so the addon renames that one line before the import. The colour, normal and roughness
  maps are used. The ambient occlusion map is left out, as the OBJ material has no place for it.

The `.blend`, `.usdc`, `.mtlx` and `.tres` files and the preview render in each ZIP are left out.

## Settings

The addon remembers one thing per project, with the project's other addon settings, so it travels with it.

| Setting | What it does |
|---|---|
| **Variant** | The variant a download of each kind starts on: the last one picked in a detail pane. |

## Network

The addon talks to `ambientcg.com` for the catalogue (its [API](https://docs.ambientcg.com/api/) v3) and the download
links, which send Studio on to `acg-download.struffelproductions.com` for the ZIP. Card images come from
`acg-media.struffelproductions.com`, which a page may read directly. The desktop app sends a `CleoEngine/<version>`
user agent. No account or key is needed.

ambientCG is run by one person, and its API asks to be used gently. The addon asks for one page at a time and only
what the tab shows. When ambientCG asks Studio to slow down, the tab says so; wait a minute and try again.
