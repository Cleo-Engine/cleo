# Live data

Live data brings readings from outside the application into the scene while it runs: temperatures, pressures, levels,
states and positions from sensors, machines and services. A **data source** (Options ▸ Project ▸ Data) says where
the readings come from and how to read them; a **Data Binding** node writes one value of them into a property of a node, every time a
new reading arrives, with no script. One binding can colour a whole floor of rooms, each by its own sensor.

It is the **Live data** feature (Project ▸ Features ▸ Data). The scripting side is in
[Live data from scripts](../scripting/data.md); a page that embeds the application can feed it too
([Embedding](../scripting/embedding.md)).

1. **Make a data source** (Options ▸ Project ▸ Data ▸ +), give it the feed's address and say how its messages carry
   their readings. **Connect** shows what arrives, and **Record** keeps a few minutes of it to build with offline.
2. **Add ▸ Data ▸ Data Binding** under the node to change, pick the source, the **Field** and the **Property**.
3. **Choose a Mapping**: a range, a gradient, steps, a lookup or text. Press Play.

Bindings run in Play and in the published application. While you edit, the scene keeps the values you gave it, so what is
saved is never a reading.

## Readings and records

A source's messages carry **records**: one reading of one thing (a sensor, a room, a pump). A record has a **key**
(which thing), a **time** and named **values**. A message may hold one record or a list of them:

```json
{ "sensors": [ { "id": "pump-3", "temp": 61.5, "state": "running", "at": "2026-12-16T09:30:00Z" },
               { "id": "pump-4", "temp": 48.0, "state": "idle",    "at": "2026-12-16T09:30:00Z" } ] }
```

Here **Records** is `sensors`, **Key** is `id`, **Time** is `at`, and the fields are `temp` and `state`. A source
keeps the latest record of every thing it has heard of, and the last few of each.

## Data Source

| Setting | Meaning |
|---|---|
| **Transport** | How the readings arrive: **WebSocket** (each message a JSON or CSV text), **Server-Sent Events**, **HTTP** (polled), **MQTT** (a broker over a WebSocket), **Page** (handed over by the page that embeds the application), or **Recording** (played back from the asset). |
| **Address** | `wss://` for a WebSocket or an MQTT broker, `https://` for Server-Sent Events and polling. |
| **Topics** | MQTT: the topics to subscribe to, one per line (`plant/+/temp`; `+` is one level, `#` the rest). |
| **Poll every** | HTTP: seconds between two requests. A response the server marks unchanged is skipped. |
| **Auth** | **None**; **Token**: a token the page that embeds the application hands over at run time, never published with the application (a bearer header over HTTP, the address's **Token parameter** over a WebSocket or SSE, the password over MQTT); **Cookies**: the page's own sign-in, for a feed on the same site. |
| **Format** | **JSON**, or **CSV** with a first line naming the columns. |
| **Records** | Where the list of records is in a message (`data.sensors`). Empty: the message itself is a record, or a list of them. |
| **Key** | The field that names a record's thing (`id`). `$topic` uses the MQTT topic. Empty: the source reports one thing. |
| **Time** | The field holding when the reading was taken (ISO text, or seconds or milliseconds since 1970). Empty: when it arrived. |
| **Fields** | The values kept, each with a name, where it is in a record (`readings.temp`; empty: its name), its type (number, on/off, text, vector, colour) and a unit. None listed: every plain value, by its own name. |
| **Stale after** | Seconds after which a thing's last reading counts as stale, so a binding can show a dead sensor. 0: never. |
| **Use recording** | Play the recorded messages back on a loop instead of connecting: a twin that runs without its live feed. |

A source opens when a binding in a running scene reads it, or a script holds it, and closes a few seconds after
nothing does. A connection that drops is made again by itself, with a growing pause.

## Data Binding

A Data Binding writes one field of a source into a property of a node, every time a new reading arrives.

| Setting | Meaning |
|---|---|
| **Source** | The data source it reads. |
| **Binds** | **A property** (the usual case): it writes the reading into a property. **An asset its parent shows**: each record names content its parent loads and shows ([Assets from data](#assets-from-data)). |
| **Field** | The value it writes, or, binding an asset, the field naming the asset. |
| **Shows in** | Binding an asset under a Model or a Decal: the slot of its material the record's texture shows in, or **The parent itself** for its whole content ([Textures from data](#textures-from-data)). |
| **Property** | What it writes into, by its path: `visible`, `position`, `light.intensity`, `model.material.properties.baseColor`, a UI Text's `text`, a variable's `variables.temp.value`. Writing to elements: `color`, `visible`, `highlight` or `ghost`, or a live property of each element, `properties.Set.Name` (`properties.Work.Status`), which it then holds like its own. |
| **Enabled** | It writes. Off: it leaves the nodes as they are. |
| **Writes to** | **Its parent** (where it is put, the usual case), **A node** it names, or **Matching nodes**: every node whose name or variable equals a record's key, each written from its own record. |
| **Node** | With **A node**: the node it writes to. |
| **Key** | With its parent or a node: the thing whose readings it writes (a record's key). Empty: the latest reading of any thing. |
| **Match in** | With matching nodes: look for them **Under a node** (its descendants), in **A group**, or among the **Elements of a model** (an [Element Model](elements.md)'s parts). |
| **Under** | The node whose descendants are matched, or the Element Model whose elements are. Empty: the binding's parent. |
| **Group** | The group whose nodes are matched. |
| **Matched** | With **Writes to** ▸ Matching: how many of the source's keys reach something it matches, and a few that reach nothing (a GlobalId misspelled, an element the model does not have). |
| **Match by** | What a node is matched to a key by: its **Name**, or one of its **Variable**s (an id kept on each node). An element: its **Element id** (GlobalId), **Element type** (`IfcPump`), **Element type name** (its type in the BIM tool, `Pump:P-200`), **Element material**, **Element classification**, **Element system** (an element in two systems is matched by either), or an **Element property** (`Pset_Pump.Tag`). |
| **Variable** | The variable holding each node's key, or the element property (`Set.Property`). |
| **Mapping** | What the reading becomes: **As it is**; **Range** (From and To onto Out from and Out to); **Gradient** (From and To onto a colour); **Steps** (the value of the last threshold the reading reaches); **Lookup** (a value for each text, as a state's colour); **Text** (a template: `{value:1} {unit}`). |
| **From** | The reading at the start of the range or gradient. |
| **To** | The reading at its end. |
| **Out from** | What a Range writes at From. |
| **Out to** | What a Range writes at To. |
| **Clamp** | A Range writes nothing past Out from and Out to. |
| **Format** | A Text's template: `{value}`, `{value:2}` for two decimals, `{unit}` for the field's unit. |
| **Gradient** | With a Gradient mapping: the colour at From (its left end) to To (its right). **Cool to hot** sets blue, green, yellow, red. |
| **Steps** | With a Steps mapping: from each threshold up to the next, the value written (a number, on/off, a colour as `1, 0.2, 0.1` or `#ff3311`, or text). |
| **Lookup** | With a Lookup mapping: the value written for each reading's text (`running`, `idle`, `fault`). |
| **Otherwise** | What a Lookup writes for any other reading. Empty: nothing. |
| **Smoothing** | Seconds to ease toward a new value (numbers, vectors and colours); 0 writes it at once. |
| **Stale value** | What **Write a value** writes for a stale reading. |
| **When stale** | When the reading is older than the source's **Stale after**: **Keep the last** value, or **Write a value** (a grey for a dead sensor). |

A matching binding looks for its nodes again when nodes are added or removed, and every second.

## Assets from data

A Data Binding set to **Binds ▸ An asset its parent shows** has its parent load content a record names while the
application runs: a model, a point cloud or a capture from a server, a scan, a sound, an image. The application stays
small, and what it shows follows the data: the scan of the room a sensor reports, the model of the part on the line, the
alarm a machine's state calls for. Put the binding under the node that shows the content, pick its **Source**, its
**Key** (the thing whose records it follows; empty: any) and the **Field** that names the asset. **Add ▸ Data ▸ Model
(Data Binding)** makes an empty Model with such a binding under it, **Add ▸ Data ▸ Element Model (Data Binding)** an
empty Element Model.

| Parent | What a record's asset may name | What it shows |
|---|---|---|
| **Model** | The address of a `.glb` (or a `.gltf` with its files beside it), or the name or id of a template of the project. | Its meshes as parts under the node, placed as the file places them. |
| **Point Cloud** | The address of a Cleo-built point cloud file (**Export scan file**), or of a `.ply`, `.las` or `.laz` scan; or a point cloud asset's id. | The points, read as the view needs them. |
| **Gaussian Splats** | The address of a Cleo-built splat file, or of a `.ply`, `.splat` or `.spz` capture; or a splat asset's id. | The capture, read as the view needs it. |
| **Volume Scan** | The address of a Cleo-built volume scan file, or a volume scan asset's id. | The scan, or a [sequence](volume-scans.md#the-volume-scan-card) of them. |
| **Sound** | The address of an audio file, or a sound's id. | The sample it plays; voices playing start again with it. |
| **Sprite** | The address of an image or a KTX2 file, or a texture's id. | The whole image, in place of its tile. |
| **Skybox** | The address of a 2:1 panorama image or KTX2 file, or a texture's id (an HDRI brought in from Poly Haven makes one). | The sky, wrapped onto the cube; a Sky Light lights the scene from it. Its own sky shows again when the binding goes. |
| **Model** or **Decal**, with **Shows in** set | The address of an image (PNG, JPEG, WebP, GIF) or a KTX2 file, or a texture's id. | The texture in that slot of its material ([Textures from data](#textures-from-data)). |
| **Element Model** | The address of an element file (`.cleoelements`, **Export element file**) or of an `.ifc` file; the name or id of a template holding an Element Model; or the name or id of one of the project's Element Models (an imported IFC file), read only when a record first names it. | The BIM model, batch by batch when progressive; its elements' looks and live values carried over by GlobalId ([CAD and BIM models](elements.md#models-from-live-data)). |

Only the latest record's asset shows. A new record cancels one still loading, the same asset again loads nothing, and
when a load fails the node keeps what it showed. Disabling the binding stops what is loading and keeps what shows;
moving it or taking it out takes its content out of its parent. What a binding shows is the running application's:
it is never saved, not listed in the scene tree, and a publish packs nothing for an address. A model's parts and the
point cloud's or capture's content fire the content events at their node (**ContentProgress**, **ContentLoaded** and
**ContentFailed**, on the `content` channel). The card's **Live** section says what the parent shows and how its load
is going.

**Sign-in** — a request to an address signs in as the binding's source says: with **Auth ▸ Cookies**, it carries the
page's cookies for that server. A script never handles credentials. The server must let the application's page read
the file: an `Access-Control-Allow-Origin` header naming the page's origin, `Access-Control-Expose-Headers:
Content-Range` for the files read by range (point clouds, splats, volume scans), and with cookies
`Access-Control-Allow-Credentials: true` and the origin named rather than `*`. When a request cannot be made, the
Logger says so.

**Ready or progressive** — by default a model's new parts, or a volume scan, replace what showed in one frame once they
are all in, images included. A point cloud or capture reads one file at a time, so it goes blank when a new one starts
and appears at once when its view's content is read. A binding's script can ask for **progressive** instead: the
content shows as it arrives, and a raw scan or capture shows a thinned preview while it builds.

**A script on the binding** chooses instead of the field. Its `onRecord(record, binding)` gets each new record, the
parent typed as the script expects (`binding.parent`), a `signal` the next record aborts, and `binding.request()`:

```ts
import { DataBindingNode, type DataBindingContext, type DataRecord, type ModelNode, Material } from 'cleo'

export default class PartModel extends DataBindingNode {
  private xray = Material.Default()

  onRecord(record: DataRecord, binding: DataBindingContext<ModelNode>) {
    const url = `https://parts.example.com/${record.values.partNumber}.glb`
    binding.request({
      asset: url,
      options: {
        reveal: 'progressive',
        // Every part drawn in one material while the part is out of tolerance.
        material: record.values.status === 'fault' ? this.xray : undefined,
        // Each part before it shows: fill in a missing material, drop textures, tint.
        process: part => { part.castShadows = false },
      },
    })
  }
}
```

What `options` holds depends on the parent: a Model's `reveal`, `material` and `process`, or for a texture its `slot`,
`materialIndex`, `reveal` and `maxSize` ([Textures from data](#textures-from-data)); a Point Cloud's or Gaussian
Splats node's `reveal`, and for a raw file at an address its `up` axis (`'auto'`, `'y'`, `'z'`, `'-y'`) and `centre`; a
Volume Scan's `reveal`, `sequence` (the scans to animate through), `scansPerSecond` and `loop`; a Sound's `play`
(start playing once it is in). `binding.request()` resolves once the content shows and rejects with why it could not. The
node's own `boundAssetState` says where its bound content is (`loading`, `ready` or `failed`, its progress and
message).

### Textures from data

Under a Model or a Decal, a binding can change one texture of its parent's material instead of its whole content: a
camera's latest still on a screen, a heat map on a floor, the label of the part on the line. Set **Shows in** to the
slot (**Base colour**, **Emissive**, **Normal**, **Roughness**, **Metallic**, **Occlusion** or **Mask**); each record's
**Field** then names the texture: an image or KTX2 file at an address, or a texture of the project by id.

The node shows it through a copy of its material, with that one slot changed. The material asset itself, every other
node that uses it, and what the node saves stay as they were, and the node's own material comes back when the binding
goes. A Model with several materials changes them all, unless a script names one (`materialIndex`).

- **An image** (PNG, JPEG, WebP, GIF) is read whole and decoded by the browser. One larger than the cap (2048 pixels a
  side, 1024 on phones and tablets, or the request's `maxSize`) is scaled down as it is decoded.
- **A KTX2 file** (Basis Universal, ETC1S or UASTC) is read by range and converted to the GPU's own compressed format,
  the way a published application's textures are: its small levels first, its larger ones as the memory budget allows,
  and none larger than the cap. Encode it flipped vertically, as Cleo's publish does (`basisu -y_flip`, or `toktx
  --lower_left_maps_to_s0t0`), or it shows upside down.
- By default the texture showing stays until the new one can be drawn (for a KTX2 file, its small levels). With
  `reveal: 'progressive'` the slot takes the new one at once; should it fail, the previous one comes back.

A texture read from an address is the node's: it goes when the next one replaces it or the binding goes. Its server
must allow it as for any address (see **Sign-in** above), with `Content-Range` exposed for a KTX2 file read by range.

```ts
import { DataBindingNode, type DataBindingContext, type DataRecord, type ModelNode } from 'cleo'

export default class LatestStill extends DataBindingNode {
  onRecord(record: DataRecord, binding: DataBindingContext<ModelNode>) {
    binding.request({
      asset: `https://cams.example.com/${record.values.camera}/latest.jpg`,
      options: { slot: 'emissiveMap', materialIndex: 0, maxSize: 1024 },
    })
  }
}
```

