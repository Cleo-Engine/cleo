# Map tiles and satellite imagery for Cleo

Cleo should get one new node, **Map Tiles** (`mapTiles`, in **Data**), that streams imagery and terrain around a latitude and longitude into the scene, and it should let Data Bindings drive it. Most of the hard parts already exist: the Point Cloud node's streaming, Data Sources, asset bindings, and the "Exact" colour path of the splats. A script-only prototype ran in a published Cleo application with real tiles. In it, a Data Source polled a public satellite catalogue, a Data Binding wrote the newest Sentinel-2 pass date into the scene, and the map showed that pass, five days old, over terrain.

![The newest Sentinel-2 pass over the Grand Canyon, chosen by a Data Binding](<../research_notes/Map tiles and satellite imagery for Cleo/latest-pass.png>)

*Foreground: the pass of 2026-12-17 (NASA GIBS, HLS S30). Behind it: USGS imagery, where that pass has no picture. Heights: AWS Terrain Tiles.*

Everything marked **measured** was run on 2026-12-22. Prices were not researched.

## Recommendation

1. **Build for a site or a region, not a globe.** Cleo's world is 32-bit metres with an ordinary depth buffer. That suits scenes up to about 50 km from the origin. A whole globe needs camera-relative rendering and a reversed depth buffer first.
2. **Define map sources in the project, beside Data Sources**, not on the node. Several nodes share them, keys stay out of scenes, and the attribution has one home.
3. **Bind satellite data in three ways**: a *date* (works with today's bindings), a *tileset* a record names (asset mode), and *positions* given as latitude and longitude (needs a new mapping).
4. **Start with open data**: Mapterhorn or AWS for terrain, NASA GIBS for dated imagery, USGS or EOX for the base. Commercial providers fit the same template, but their terms need a decision from you.
5. **Leave photorealistic 3D Tiles for later.** They need a different loader, Draco decoding and Earth-centred coordinates.

## What the prototype showed

The scene script picks tiles, downloads them, builds a 33 × 33 grid per tile with heights, and swaps parents for children. It is saved in [prototype_scenes.ts](<../research_notes/Map tiles and satellite imagery for Cleo/prototype_scenes.ts>).

| Measured, 1280 × 720, WebGPU | Canyon, USGS + terrain | Latest pass, two image layers + terrain |
|---|---|---|
| Tiles drawn / kept | 203 / 291 | 67 / 100 |
| Zoom levels on screen | 11 to 16 | 11 to 12 |
| Requests / downloaded | 467 / 28 MB | 300 / 15.4 MB |
| Time until complete | 9.5 s, empty cache, 12 requests at once | 4.0 s, cache partly warm |
| Render CPU per frame | 1.4 ms, 215 draws | 0.9 ms, 91 draws |
| Building one tile's mesh | 0.36 ms | 0.33 ms |

WebGL 2 drew the same canyon picture. The run also turned up problems the node has to solve:

- **Exposure ruins imagery.** With auto exposure on, areas with no picture drew black, the exposure rose, and the rest turned white. With exposure fixed, the picture was right, though the tone mapping still washes colours out. Splats and Volume Scans already avoid this with **Exact** colours, laid over the image after tone mapping (`compositeExact`). Map tiles need the same setting, on by default.
- **A satellite pass has edges.** Dated tiles are transparent where the satellite did not look. The node needs a base layer under a dated layer.
- **Terrain tiles do not meet.** Two real neighbouring levels differ by up to 54 m along their shared edge (mean 2.8 m). Without skirts, 390 pixels showed through as white specks; hanging a skirt from each tile's edge hid them.

## The node

| Section | Properties |
|---|---|
| **Place** | `latitude`, `longitude`, `height` (what the node's origin stands for; or the ground there), `radius` |
| **Imagery** | `imagery` (a map source), `overlay` (a second one on top), `overlayOpacity`, `date` |
| **Terrain** | `terrain` (a map source, or none for flat), `exaggeration` |
| **Look** | `colours` (Exact, or In the scene's light), `brightness` |
| **Detail** | `detail` (texels per pixel), `maxZoom`, `memoryBudget` |

It streams in the editor too, as a Point Cloud does. Bindings run only in Play, so the editor shows the saved `date`.

### Map sources

A map source is an entry in **Options ▸ Project ▸ Data**, saved as `config.data.maps`:

```ts
interface MapSourceDef {
  id: string; name: string;
  /** `{z}` `{x}` `{y}`, and `{date}` `{key}` where the service has them; or a TileJSON address that fills the rest in. */
  url: string;
  holds: 'imagery' | 'terrain';
  heights?: 'terrarium' | 'mapbox';       // how a terrain tile's colours become metres
  tileSize: 256 | 512; minZoom: number; maxZoom: number;
  rows: 'xyz' | 'tms';                    // rows counted from the north or from the south
  bounds?: [west: number, south: number, east: number, north: number];
  attribution: string;                    // shown on screen while its tiles are drawn
  auth: 'none' | 'key' | 'token' | 'cookies';
}
```

One template covers XYZ, TMS and WMTS services, since WMTS only orders the address differently. `token` works as it does for Data Sources: the embedding page hands it over and it is never published. A `key` saved in the project does ship in a web application, so the provider must restrict it to your domain.

### Placing tiles

- **Position each vertex properly.** Turn Web Mercator into latitude and longitude, then into metres east, up and south of the node's origin, in 64-bit on the CPU. Store vertices relative to their tile's centre. The shortcut the prototype used, scaling Mercator by the origin's latitude, puts a point at latitude 36° that is 1 km north 3 m off, 10 km north 38 m off and 50 km north 305 m off (calculated on the WGS 84 ellipsoid). That is enough to misplace buildings and sensors. The full conversion also gives the Earth's curve for free: 7.9 m of drop at 10 km, 196 m at 50 km.
- **Axes.** East is +X, up is +Y, north is −Z. This matches the Y-up convention in [georef.ts](../src/elements/georef.ts), so BIM models can line up.
- **Heights.** Terrarium decodes as `R × 256 + G + B / 256 − 32768`. Decode without colour conversion or premultiplied alpha, or the metres come out wrong. Terrain tiles give height above sea level; GPS feeds often give height above the ellipsoid, and the two can differ by tens of metres.

### Choosing and drawing tiles

Walk the tile quadtree from a coarse level. Split a tile while one of its texels covers more than `detail` pixels, and keep drawing the parent until every visible child is ready. Simulated tile counts at 1920 × 1080 and a 60° view:

| View | 1 texel per pixel | 1 texel per 2 pixels |
|---|---|---|
| 1 km up, looking down 45° | 126 tiles, 42 MB | 40 tiles, 13 MB |
| 1 km up, looking down 15° | 258 tiles, 86 MB | 90 tiles, 30 MB |
| 150 m up, looking down 30° | 382 tiles, 127 MB | 152 tiles, 51 MB |

The megabytes are uncompressed 256-pixel tiles with mips, for the drawn tiles only; parents kept for zooming out add roughly half again. 512-pixel tiles need fewer requests for the same pixels.

**Draw them in their own render pass**, built like [render/pointClouds.ts](../src/graphics/render/pointClouds.ts), with one draw per tile and two textures (base and overlay) blended in the shader. The prototype used a ModelNode per tile, which is fine for a script but wrong for the node: each tile joins the scene, and Data Bindings that match nodes search again whenever the scene's node count changes ([dataBindingNode.ts:465](../src/core/scene/nodes/dataBindingNode.ts#L465)). A pass also gives Exact colours, overlay opacity and a fade between dates. At about 200 draws and 1.4 ms, texture arrays are not worth it yet.

Fetch, decode and mesh building belong in a worker. Allow about 12 requests at once, cancel those no longer wanted, and evict the least recently drawn tiles by bytes.

### Missing tiles are not all alike

| Service | What it does where it has nothing (measured) |
|---|---|
| NASA GIBS | 404 for a date it lacks; transparent PNG outside the pass |
| USGS | 404 past its deepest level (at zoom 18 here; zoom 16 worked) |
| Esri World Imagery | A 200 with a 2,521-byte placeholder picture; `?blankTile=false` makes it a 404 |

The node should treat a 404 as "draw the parent" and never retry it in a loop.

## Binding satellite data

### 1. A date (works with today's bindings)

Satellite archives publish a STAC catalogue: a JSON list of passes. Cleo's Data Source reads it with no changes; the parser returned correct records from a live reply. These settings ran in the prototype:

| Data Source | Value |
|---|---|
| Transport, poll | HTTP, every 3600 s |
| Address | `https://earth-search.aws.element84.com/v1/collections/sentinel-2-l2a/items?bbox=…&limit=1&sortby=-properties.datetime&query={"eo:cloud_cover":{"lt":20}}` (the query URL-encoded) |
| Records / Key / Time | `features` / `collection` / `properties.datetime` |
| Field | `captured`, path `properties.datetime`, text |

A Data Binding under the Map Tiles node then writes `captured` into `date`, and the node puts `YYYY-MM-DD` into `{date}`. Two details matter:

- **Use `limit=1`.** When a reply holds several records with one key, the last one wins ([hub.ts:285](../src/data/hub.ts#L285)), so a newest-first list would leave you with its oldest pass.
- **Ask the catalogue, not the tile service, for "latest".** GIBS accepts `default` as a date, but for the MODIS layer it returned a 1.7 KB tile where dated ones were 8 to 11 KB. For HLS S30, all ten recent Sentinel-2 dates from the catalogue returned tiles.

When the date changes, load the new layer behind the old one and swap when it is complete, as asset bindings do with `reveal: 'ready'`.

### 2. A tileset (asset mode)

Make the node a `BoundAssetTarget` with a new kind, `mapTiles`. A record can then name a map source of the project, a tile template or a TileJSON address: this week's drone survey, a flood map, a new mosaic.

```ts
binding.request({ asset: record.values.tiles, options: { layer: 'overlay', opacity: 0.7, reveal: 'ready' } })
```

### 3. Positions on the map

Ships, sensors, fires and weather stations arrive as latitude and longitude. Bindings cannot place them today: they write scene metres, and a GeoJSON point `[lon, lat]` has two numbers, which the `vec3` field type rejects ([source.ts:183](../src/data/source.ts#L183)). Add:

- a field type **Map position**, reading `[lon, lat, height?]`, `{ lat, lon }` or `"lat, lon"`;
- a mapping **Position on the map**, which turns it into scene metres through a Map Tiles node, with **On the ground** to stand it on the terrain;
- script calls `map.toScene(lat, lon, height)`, `map.toMap(position)` and `map.heightAt(lat, lon)`.

An Element Model that knows its map coordinates (`EPSG:25832` and similar) can be aligned the same way. UTM zones need only a short formula; other coordinate systems need a projection library or typed-in values.

## Where the tiles come from

All of these answered a browser-style request with permission for any origin (CORS), except where noted.

| Source | What | Key | Terms that matter |
|---|---|---|---|
| [Mapterhorn](https://mapterhorn.com/data-access/) | Terrain, worldwide, 512 px | No | Commercial use, caching and self-hosting [allowed](https://mapterhorn.com/faq/); no rate limit today |
| [AWS Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) | Terrain, 256 px, zoom 15 worked | No | Attribution varies by data source |
| [NASA GIBS](https://nasa-gibs.github.io/gibs-api-docs/access-basics/) | Dated imagery; HLS S30 to zoom 12 (about 30 m) | No | Open data, acknowledgement asked for |
| [USGS National Map](https://www.usgs.gov/faqs/what-are-terms-uselicensing-map-services-and-data-national-map) | Aerial imagery, United States | No | Public domain |
| [EOX Sentinel-2 cloudless](https://eox.at/2025/03/sentinel-2-cloudless-2024/) | Cloud-free yearly mosaic, 10 m | No | 2016 is CC BY; 2018 to 2024 are **non-commercial** unless licensed |
| [Copernicus Data Space](https://documentation.dataspace.copernicus.eu/APIs/SentinelHub/OGC/WMTS.html) | Sentinel-2 by date and cloud cover | Account | [10,000 requests a month](https://documentation.dataspace.copernicus.eu/Quotas.html) for general users; tiles not tested |
| [MapTiler](https://docs.maptiler.com/cloud/api/tiles/) | Worldwide satellite | Yes | Free plan is [non-commercial](https://www.maptiler.com/terms/cloud/); no bulk download; tiles not tested |
| [Mapbox](https://docs.mapbox.com/api/maps/raster-tiles/) | Worldwide satellite | Yes | See below; tiles not tested |
| [Esri World Imagery](https://www.arcgis.com/home/item.html?id=10df2279f9684e4a9f6a7f08febac2a9) | Worldwide, sub-metre in many places | Not enforced | Under Esri's Master License Agreement, and not for offline export |
| [Google Map Tiles](https://developers.google.com/maps/documentation/tile/policies) | Worldwide satellite and 3D | Yes | See below; tiles not tested |

- **Esri** served tiles without a key, but I found no statement that a third-party application may use them that way. Treat it as needing an ArcGIS account until Esri confirms otherwise.
- **Mapbox** ([Product Terms, October 2026](https://www.mapbox.com/legal/product-terms)) requires a commercial licence for production use in "business intelligence or analytics", which may describe many Cleo data applications. It requires its mobile SDKs in mobile apps, limits on-device caching to 30 days, and bars using the service to develop anything that competes with its products. Its terrain tiles are [for its own SDKs only](https://docs.mapbox.com/data/tilesets/reference/mapbox-terrain-dem-v1/).
- **Google** withholds satellite and photorealistic tiles from projects with a [billing address in the European Economic Area](https://developers.google.com/maps/comms/eea/map-tiles). It also bans pre-fetching and storing tiles except as its terms allow, and needs a session token, its logo, and copyright text fetched per view.

**Attribution must be on screen.** Several of these require it, and Cleo's `CREDITS.txt` does not satisfy that. The node should show a small credits line in Studio and in the application, listing the sources being drawn, with `map.credits` for applications that design their own.

## Traps in the current engine

| Trap | Effect | What to do |
|---|---|---|
| `openUrl` reads a file whole when it cannot see `Content-Range` ([httpRanges.ts:140](../src/core/assets/httpRanges.ts#L140)) | Mapterhorn's archive and the Sentinel-2 image files answer range requests but do not expose that header. Cleo would then ask for the entire file: 355 GB for Mapterhorn's | Fix before any PMTiles support: accept a 206 of the length asked for, and refuse a whole read above a size limit |
| Ordinary 24-bit depth ([camera.ts:242](../src/core/camera.ts#L242)) | With near at 0.1 m, depth steps are about 60 m at 10 km; with near at 1 m, 6 m; at 10 m, 0.6 m | Never overlap tiles of two levels; warn when a camera's near and far do not suit the map |
| A new `Camera`'s far is 100 unless set ([camera.ts:106](../src/core/camera.ts#L106)) | The map is invisible past 100 m | Offer to set it when the node is added |
| No Draco support ([gltfLoader.ts:273](../src/graphics/utils/gltfLoader.ts#L273)) | Rules out 3D Tiles sets compressed that way | Part of the 3D Tiles work |

## Build order

1. **The node.** Map sources, imagery, overlay, terrain, streaming, Exact colours, the credits line, and a bindable `date`. This alone delivers live satellite imagery.
2. **Data on the map.** The Map position field and mapping, the script calls, and Element Model alignment.
3. **Tilesets from data, and offline maps.** Asset mode, a PMTiles reader, and packing a region into a published application, only from sources whose terms allow it.
4. **Later.** Ground colliders near a point, vector data (roads, borders), and 3D Tiles.

The Point cloud feature is the template for phase 1. The engine side is `src/mapTiles/` (tile maths, selection, streaming: pure and testable), the node, its declared properties, the render pass with its stand-in, shader programs for both backends, and entries in [catalog.ts](../src/modules/catalog.ts), [loaders.ts](../src/modules/loaders.ts) and [nodeType.ts](../src/core/scene/nodes/nodeType.ts). The Studio side is the Add palette, the node card, the map sources panel, publish packing, the MCP catalogue and the docs.

## Decisions

Taken on 2026-12-22, for the first version (the Map Tiles node, [docs/studio/map-tiles.md](../docs/studio/map-tiles.md)):

1. **Site or globe?** Up to 50 km round a point.
2. **Which sources ship as presets?** Open-licence ones only. Sentinel-2 cloudless 2016 by EOX (CC BY 4.0) joined the four recommended here, as the worldwide imagery they lack.
3. **Can an application go offline with maps?** Packing them is out of scope for now. A map source whose address is a folder on disk is read as it is, in a desktop application.

## Not checked

- Commercial tiles were not requested: that needs accounts and keys.
- Moving-camera behaviour. The prototype's camera stood still, so streaming while flying is untested.
- Phones, and memory on the GPU. The megabytes above are calculated, not measured.
- The licence and attribution text of each layer inside GIBS and AWS Terrain Tiles.
