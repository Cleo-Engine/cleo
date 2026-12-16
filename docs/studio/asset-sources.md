# Asset sources

An asset source is an online asset library that Studio browses, downloads from and imports. An addon brings
each source, and the source gets a dock tab of its own. You drag a card from that tab onto the viewport or the
Assets explorer, and Studio downloads the asset, imports it and places it. [Poly Haven](poly-haven.md) is the first source, [Sketchfab](sketchfab.md) the second and
[ambientCG](ambientcg.md) the third. [Prefabs](prefabs.md) is a source of another kind: its cards are ready-made
gameplay (templates with their scripts and art), which a drop installs and places rather than imports.

## The browser

The browser is the source's dock tab. A bar across the top filters the cards, a grid of cards fills the middle, and
clicking a card opens its details on the right.

- **Kind** — the joined strip of icons at the top left chooses models, materials or HDRI skies. A source of one kind
  (Sketchfab: models) shows none.
- **Search** — words that every result must contain, in its name, tags or categories. A source may also rank the
  results by what the words mean ("Best match"). Esc clears the box.
- **Category** — shows one of the source's categories, with the number of assets in each when the source counts them.
- **Filters** — narrowings a source offers beyond these, one list each (Sketchfab's license, triangle budget and
  animation). Each starts on "any".
- **Order** — the orders the source offers: most downloaded or liked, newest, by name. "Best match" is the default
  while there is a search, for a source that ranks by meaning; ambientCG keeps its own popular order.
- **Account** — the person icon at the right, for a source whose downloads need your account. See
  [Signing in](#signing-in).

The bar wraps onto a second row when the dock is too narrow for all of it. A card with a tick is already in the
project. A card with a warning triangle has a license that limits what an application may do with it (not for commercial use,
no changed versions, editorial only); its tooltip says which. Scrolling to the end of the grid loads more cards. The count says how many assets match, or "96+" while a source that does not count them
has more. The source's credit line ("Powered by Poly Haven", "Models provided by Sketchfab") stays at the foot of the
tab and links to its site.

### Signing in

Some sources let anyone browse but only their members download (Sketchfab). The first download from such a source asks
you to sign in: paste the key the source's site gives you (Sketchfab calls it your API token; the window links to the
page that shows it). Studio checks it with the source, and keeps it on this computer only:

- never in the project, so a project you share, bundle or publish carries no one's key;
- in the desktop app, encrypted with your system's key store (Windows' DPAPI, the macOS Keychain, the Linux secret
  service). Where there is none, Studio keeps it until you close it, and asks again next time;
- in a browser, in Studio's local storage for that site, where any script running on Studio's page could read it.

The person icon turns green while you are signed in; its tooltip says as whom. Click it for a link to your page on the
source and **Sign out**, which forgets the key on this computer. When the source refuses a key it accepted before
(you made a new one), the next download asks again.

## The details

Clicking a card opens its details: a larger preview, its authors, what it costs to download, its license, a few facts
(size, polygons, coverage, dynamic range), its description and its tags. Clicking a tag searches for it. The strip of
three icon buttons:

- **Add to the project** — downloads and imports it, without placing it.
- **Place** — brings it in and puts it into the scene the way a drop in the middle of the view would. A model goes in
  front of the camera, a material goes onto the selected model (every one of its material slots), and a sky becomes
  the scene's sky.
- **Open its page** — the asset's page on the source's site, in your browser.

### Resolution

The download to make: a texture resolution (1K, 2K, 4K, 8K), with the size of its files. Sketchfab offers the model's
original textures, or the same textures reduced to at most 4K, 2K or 1K after the download. The choice is remembered
for that kind of asset in the project, and is also what a dragged card downloads. A source falls back to the nearest
smaller resolution, and then the smallest one, when an asset does not come in the one asked for.

### License

The license the source publishes the asset under, linked to its text, and what it asks of you: whether you must credit
the authors, whether you may use it commercially, whether a changed version may be shared (Creative Commons'
NoDerivatives) and whether it must be shared under the same license (ShareAlike). The line turns amber when the license
limits what an application may be. The source's own summary follows when it gives one. Every Poly Haven asset is CC0: no credit
is required, though Poly Haven appreciates it, and any use, commercial included, is allowed. Each Sketchfab model has
its own license; most ask for credit, which the published application carries in its [credits](publishing.md#credits).

## Dragging an asset in

You can drag a card onto two places.

- **The viewport** — the asset is downloaded, imported, and placed where you dropped it.
  - A model is placed at the point under the cursor, like a model dragged from the Assets explorer.
  - A material goes onto the material slot of the model under the cursor. Dropped on nothing, it is only added to the
    library.
  - An HDRI sky becomes the scene's sky and lights its reflections. It replaces a Skybox or Sky Atmosphere already in
    the scene, and only works in a scene tab.
- **The Assets explorer** — the asset is downloaded and imported into the folder you drop it on: a folder card, a
  folder in the tree, or the folder you are browsing.

Hold a dragged card over a dock tab for a moment and that tab comes to the front. That is how you carry a card from
the source's tab to the Assets tab beside it.

A model always goes through the [model import wizard](models-and-materials.md#the-review-modal) first, as any model
file does. **Normalize size** starts off there for Poly Haven and ambientCG, whose models are already in metres, and on
for Sketchfab, whose models come at any scale. The download runs on a progress card that can be cancelled. If you switch tabs, close the scene or start an application while it downloads, the
asset stays in the library and is not placed.

Dropping an asset the project already has (the same asset at the same resolution) places the copy in the project, with
no second download. To download it again, use **Add to the project**.

## Where the files go

A viewport drop or **Add to the project** puts everything a download makes into one folder of the explorer, named
`/<Source>/<Models|Materials|HDRIs>/<Name>`: its model, its materials and its textures, with their images in
`Source/`. The source's folder is a [root](assets.md#roots) of its own beside the project's, so what was downloaded
stays apart from the application's own assets until you move it in. A drop on one of the application's folders lands there instead
(a model in a new folder named after it, `Props/<Name>`); a drop on the source's root lands in its usual place. The
files are ordinary assets after that: move them into the application's folders, rename or edit them like any other (nothing
can be moved back in). In a desktop project they are written into the project folder like everything else.

- **A model** — what the model import wizard makes from the downloaded glTF or OBJ: a model asset, its materials and its
  textures, laid out as every model import is: a folder per material holding the material, the textures only it
  reads and its instances, and **Shared/Textures** for the ones several read. See
  [Where an import puts things](models-and-materials.md#where-an-import-puts-things).
- **A material** — a PBR material asset over the texture set's maps: base colour, normal, the packed occlusion,
  roughness and metalness map (or separate ones), and a height map for parallax. A set that has them adds an emission
  map, which makes the material glow in the map's colours, and an opacity map, which cuts the surface away where the
  map is darker than mid-grey (a grate, a leaf). When the source gives the real size
  that one repeat of the texture covers, the material is box-projected at that size, so a 2 m plank texture shows at
  2 m on any shape.
- **An HDRI sky** — the panorama, a Radiance `.hdr` or an OpenEXR `.exr`, is cut into the six faces of a Skybox and
  kept as six textures. The sky is stored in
  8 bits, so its brightest parts are eased under white rather than clipped. A Skybox node with those faces becomes the
  scene's sky and its environment map.

## Provenance

Where an asset came from. The model, material and texture assets a download makes keep their provenance: the source,
the asset's name and id there, the resolution, its license and what it asks, its authors, what Studio changed in the
download (textures reduced in size), and when it was downloaded. It is shown in the asset's inspector, with a button
that opens the asset's page, and it travels with the project in its bundle and its project folder. Saving or editing
the asset keeps it. It never holds the key you signed in with.

The project uses provenance to know what it already holds: the browser ticks those cards, and a drop places the copy
the project has instead of downloading it again. It is also what the project's credits are made from: **Options ▸
Project ▸ Credits** lists every downloaded asset, and a publish writes the ones the application ships into
[CREDITS.txt](publishing.md#credits).

### Missing files

A downloaded texture whose image the project no longer holds draws as nothing, and its inspector says the image is
missing. Provenance is enough to get it back: **Download again from <Source>** in the texture's inspector, or
**Download N missing files again** on the right-click menu of a model, material, texture or folder in the Assets
panel, downloads the same asset at the same resolution and puts each missing image back under its texture, in the
texture's `Source/` folder. Everything that used the texture draws it again, and the next save keeps the image.
Dropping or adding an asset whose images are missing does the same before placing it. The source's addon has to be
on (**Project ▸ Addons**), and a source that needs an account asks you to [sign in](#signing-in) first.

Earlier versions of Studio could lose the images of a downloaded model this way, and of any `.gltf` imported with its
texture files beside it: the textures were filed as having no image while their files were still being read.

## The AI agent

An AI agent working on the project through the [agent link](ai-agent-link.md#asset-sources) can search the sources
whose addons are on and import from them, as their tabs do. It keeps to licences an application may be sold with unless you ask
otherwise, never turns an addon on, and never opens a sign-in: a source that needs your account downloads for it only
once you have signed in from its tab.

## Network

The browser reads the source's catalogue and images, and downloads its files, straight from the source's servers. On
the web and in the desktop app alike, Studio sends nothing about you or your project; a source you signed in to gets
your key with the requests that need it (a download), and no other. Each download is checked against the size the
source gave before it is imported, and a ZIP is checked file by file before anything is taken from it.

A web page can only read a server that allows it (CORS). A source whose servers do not, such as ambientCG, works in
the desktop app only, and its tab in a browser says so. In the desktop app, the app itself makes that source's
requests: only to the servers its addon names, only over https, never to an address on your own network, and without
your cookies.
