# Asset sources

An asset source is an online asset library that Studio browses, downloads from and imports. It works the way
Unreal's Bridge (Megascans) and Fab do. An addon brings each source, and the source gets a dock tab of its own. You
drag a card from that tab onto the viewport or the Assets explorer, and Studio downloads the asset, imports it
and places it. [Poly Haven](poly-haven.md) is the first source.

## The browser

The browser is the source's dock tab. A bar across the top filters the cards, a grid of cards fills the middle, and
clicking a card opens its details on the right.

- **Kind** — the joined strip of icons at the top left chooses models, materials or HDRI skies.
- **Search** — words that every result must contain, in its name, tags or categories. A source may also rank the
  results by what the words mean ("Best match"). Esc clears the box.
- **Category** — shows one of the source's categories, with the number of assets in each.
- **Order** — most downloaded, newest or by name. "Best match" is the default while there is a search.

A card with a tick is already in the project. Scrolling to the end of the grid loads more cards. The source's credit
line ("Powered by Poly Haven") stays at the foot of the tab and links to its site.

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

The download to make: a texture resolution (1K, 2K, 4K, 8K), with the size of its files. The choice is remembered for
that kind of asset in the project, and is also what a dragged card downloads. A source falls back to the nearest
smaller resolution, and then the smallest one, when an asset does not come in the one asked for.

### License

The license the source publishes the asset under, linked to its text, and what it asks of you: whether you must credit
the authors, and whether you may use it commercially. Every Poly Haven asset is CC0: no credit is required, though
Poly Haven appreciates it, and any use, commercial included, is allowed.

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
file does. **Normalize size** starts off there, because a source's models are already in metres. The download runs on
a progress card that can be cancelled. If you switch tabs, close the scene or start a game while it downloads, the
asset stays in the library and is not placed.

Dropping an asset the project already has (the same asset at the same resolution) places the copy in the project, with
no second download. To download it again, use **Add to the project**.

## Where the files go

A viewport drop or **Add to the project** puts everything a download makes into one folder of the explorer, named
`/<Source>/<Models|Materials|HDRIs>/<Name>`: its model, its materials and its textures, with their images in
`Source/`. The source's folder is a [root](assets.md#roots) of its own beside the project's, so what was downloaded
stays apart from the game's own assets until you move it in. A drop on one of the game's folders lands there instead;
a drop on the source's root lands in its usual place. The files are ordinary assets after that: move them into the
game's folders, rename or edit them like any other (nothing can be moved back in). In a desktop project they are
written into the project folder like everything else.

- **A model** — what the model import wizard makes from the downloaded glTF: a model asset, its materials and its
  textures.
- **A material** — a PBR material asset over the texture set's maps: base colour, normal, the packed occlusion,
  roughness and metalness map (or separate ones), and a height map for parallax. When the source gives the real size
  that one repeat of the texture covers, the material is box-projected at that size, so a 2 m plank texture shows at
  2 m on any shape.
- **An HDRI sky** — the panorama is cut into the six faces of a Skybox and kept as six textures. The sky is stored in
  8 bits, so its brightest parts are eased under white rather than clipped. A Skybox node with those faces becomes the
  scene's sky and its environment map.

## Provenance

Where an asset came from. The model, material and texture assets a download makes keep their provenance: the source,
the asset's name and id there, the resolution, its license and its authors, and when it was downloaded. It is shown in
the asset's inspector, with a button that opens the asset's page, and it travels with the project in its bundle and
its project folder. Saving or editing the asset keeps it.

The project uses provenance to know what it already holds: the browser ticks those cards, and a drop places the copy
the project has instead of downloading it again.

### Missing files

A downloaded texture whose image the project no longer holds draws as nothing, and its inspector says the image is
missing. Provenance is enough to get it back: **Download again from <Source>** in the texture's inspector, or
**Download N missing files again** on the right-click menu of a model, material, texture or folder in the Assets
panel, downloads the same asset at the same resolution and puts each missing image back under its texture, in the
texture's `Source/` folder. Everything that used the texture draws it again, and the next save keeps the image.
Dropping or adding an asset whose images are missing does the same before placing it. The source's addon has to be
on (**Project ▸ Addons**).

Earlier versions of Studio could lose the images of a downloaded model this way, and of any `.gltf` imported with its
texture files beside it: the textures were filed as having no image while their files were still being read.

## Network

The browser reads the source's catalogue and images, and downloads its files, straight from the source's servers. On
the web and in the desktop app alike, Studio sends nothing about you or your project. Each download is checked
against the size the source gave before it is imported.
