# Map tiles

A **Map Tiles** node puts a real place in the scene: satellite or aerial pictures of the ground, laid on its relief, up
to 50 km round a point. It is read from a map service as the camera needs it, fine near the camera and coarse far away,
so there is nothing to import. Your models, elements and sensors stand on it where they are in the world.

It is the **Map tiles** feature (Project ▸ Features ▸ Data).

1. **Add ▸ Data ▸ Map Tiles**, and type the place's **Latitude** and **Longitude**.
2. **Set how far it goes** (Radius) and pick its **Imagery**. A new map starts under the camera's feet: press **F** in the
   viewport to stand back and see all of it.
3. **Raise the application's camera's Far**: a new Camera sees 100 m, and a map goes on for kilometres. Raise its Near too
   (to 1 or more), or far ground flickers. Studio's own camera does this by itself.

The node's origin is the place, on the ground: east is +X, up is +Y, north is -Z, and one unit is a metre. The Earth's
curve is in it (the ground 10 km away is 8 m lower, 50 km away 196 m).

## The Map Tiles card

Above the rows, the card says how many tiles are in view, how many are on their way, and what keeps the map from showing.

### Place

Where on Earth the node's origin is, and how much ground is round it.

| Setting | Meaning |
|---|---|
| **Latitude** | Degrees north of the equator; south is negative. |
| **Longitude** | Degrees east of Greenwich; west is negative. |
| **Origin on the ground** | The node's origin lies on the ground at that place. Off: at a height you give, so two maps, or a map and a survey, share one zero. |
| **Origin height (m)** | Metres above sea level the origin stands for. |
| **Radius** | How far round the place the map goes, up to 50 km. |

### Pictures

What lies on the ground, and how its colours are shown.

| Setting | Meaning |
|---|---|
| **Imagery** | The map source of the pictures. None: the relief alone, shaded. |
| **Overlay** | A second source over it: a satellite's last pass, a survey, a weather layer. See-through where it has nothing. |
| **Overlay opacity** | How much of the overlay shows. |
| **Date** | The day to show, for a source that keeps one picture for each: `2026-06-30`, or a timestamp of that day. Empty: yesterday. |
| **Colours** | **Exact**: the pictures as they are, whatever the scene's light and exposure. **In the scene's light**: lit and shadowed with the rest of the scene. |
| **Brightness** | A multiplier on the colours. |
| **Relief shading** | In Exact colours, how much slopes are shaded, as on a printed map. |

In Exact colours the map is laid over the finished picture wherever it is what the camera sees. So no shadow falls on it,
and see-through things in front of it (lines, particles, glass, water) are hidden: use **In the scene's light** where
they must show. Gaussian Splats and Volume Scans in Exact colours do show over it. A Wide Camera and a movie render draw
an Exact map in the scene's light.

### Relief

The shape of the ground.

| Setting | Meaning |
|---|---|
| **Heights** | The map source of the heights. None: flat ground at sea level. |
| **Exaggeration** | How much heights are stretched: 1 is true, 0 is flat. |

### Detail

How fine the map is, and what it may cost.

| Setting | Meaning |
|---|---|
| **Detail** | Above 1, finer tiles at the same distance; below, fewer. |
| **Deepest zoom** | The finest tiles read. Each zoom is twice as fine as the last. |
| **Memory (MB)** | How much of the graphics card's memory its pictures may take. |
| **Show credits** | The line at the bottom right naming who made what is shown. Most sources ask for it; off, show `credits` yourself. |

## Open sources

Every project has these. They are open data and need no key.

| Source | Holds | Finest | Licence and terms |
|---|---|---|---|
| **Sentinel-2 cloudless** | The world without clouds, in 2016 | 10 m | CC BY 4.0, by EOX |
| **USGS imagery** | Aerial pictures of the United States | About 1 m | Public domain |
| **NASA Sentinel-2 by date** | What the satellites saw on a day: strips of the Earth, see-through between them | 30 m | Free to use, credited |
| **NASA MODIS by date** | The whole Earth each day, clouds and all | 250 m | Free to use, credited |
| **Mapterhorn terrain** | Heights of the world, finer where a country gives its own | Varies | Open data, credited |
| **AWS Terrain Tiles** | Heights of the world | About 30 m | Open data, credited |

They are other people's servers: a published application asks them for tiles as Studio does, and shows no map without a
connection. For heavy use, serve tiles of your own.

## Map sources

Options ▸ Project ▸ Data ▸ **Map sources** holds the project's own: a server of yours, a provider you have an account
with, a drone survey, a folder of tiles. Every Map Tiles node can pick them.

| Setting | Meaning |
|---|---|
| **Map name** | What nodes list it as. |
| **Tile address** | Where a tile is, with `{z}`, `{x}` and `{y}` where its zoom, column and row go. `{date}` is the node's Date, `{-y}` a row counted from the south, `{s}` one of `a`, `b`, `c`. |
| **Holds** | **Pictures** or **Heights**. |
| **Heights as** | How a height tile's colours are metres: **Terrarium**, or **Terrain-RGB**. |
| **Tile size** | A tile's side, 256 or 512 pixels. |
| **First zoom** | The coarsest zoom it has. |
| **Last zoom** | The finest zoom it has: past it, its last tiles are stretched. |
| **Rows from** | **North** (XYZ, the usual), or **South** (TMS). |
| **Covers** | The whole world, or a part of it: nothing is asked for outside. |
| **West** | The part's west edge, in degrees. |
| **South** | Its south edge. |
| **East** | Its east edge. |
| **North** | Its north edge. |
| **Credit** | Who the tiles are by, for the credits line. |
| **Credit link** | The page the credit opens. |

An address is published with the application, so a key in it can be read by anyone who has the application. Use one
that its provider restricts to your site, and read the provider's terms: some forbid keeping tiles, or using them
outside their own maps.

### Tiles on disk

A map is never packed into a published application. It can read one from files outside it, by its address:

- **A folder on the computer**, in a desktop application: `D:\maps\site\{z}\{x}\{y}.png`, or
  `file:///D:/maps/site/{z}/{x}/{y}.png`. Only pictures numbered like that are read (PNG, JPEG or WebP).
- **A folder beside the application**, on the web or the desktop: `tiles/{z}/{x}/{y}.png`, copied next to the published
  `index.html`.
- **A tile server on the computer or its network**: `http://localhost:8080/{z}/{x}/{y}.png`.

The first works in Studio's desktop application too, but not in Studio in a browser: a web page cannot read a folder.
Tools such as GDAL's `gdal2tiles` cut a GeoTIFF into such a folder (its rows count from the south unless told `--xyz`).

## Satellite data

A [Data Binding](data.md) under the node writes into it while the application runs. A map that shows a satellite's latest
clear pass:

1. **Make a data source** that asks a satellite catalogue. For Earth Search, an HTTP source polled every hour, with
   **Records** `features`, **Key** `collection`, and a field `captured` at `properties.datetime`:
   `https://earth-search.aws.element84.com/v1/collections/sentinel-2-l2a/items?bbox=-112.2,36.0,-112.0,36.2&limit=1&sortby=-properties.datetime`
2. **Set the node's Overlay** to NASA Sentinel-2 by date.
3. **Add a Data Binding under it**: that source, the field `captured`, the property `date`.

When a new pass is listed, its pictures are read behind the ones on screen and take their place once they are here. A
binding can write the other settings the same way: `latitude` and `longitude` to follow something, `imagery` to change
source by its id, `overlayOpacity` to fade a layer.

## Placing things

In Studio the map is ground: **Surface snap** and **End** set things down on it, and the wheel zooms to it
([Scene authoring](scene-authoring.md)). Scripts place things by latitude and longitude.

`toScene` gives a place's point in the scene, `toMap` the place of a point, and `heightAt` the ground's height. The
heights are the best read so far, so they sharpen as the camera nears.

```ts
import { Data, MapTilesNode, Node } from 'cleo'

export default class Trucks extends Node {
    public map: MapTilesNode | null = null

    onUpdate() {
        for (const truck of this.children) {
            const reading = Data.latest('Fleet', truck.name)?.values
            // On the ground, wherever it is; null until the map knows its own place.
            const at = reading && this.map?.toScene(reading.lat as number, reading.lon as number)
            if (at) truck.setPosition(at)
        }
    }
}
```

A click finds the ground as it is drawn, like any other node. The map has no collider: nothing lands on it by physics.
