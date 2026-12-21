# Embedding an application in a web page

A published web application can live inside another web page — a dashboard, a product page, a training portal — and that
page can drive it: switch scenes, find nodes, read and set their properties, move the camera, hear what the user
clicks, and trade events with the application's scripts.

Turn it on in **Options ▸ Project ▸ Publishing ▸ Embedding**, name the pages allowed to drive the application, and publish for the web.
The published folder then holds `cleo-embed.js` beside `index.html`: the script the page loads.

## The page's side

```html
<div id="twin" style="width: 960px; height: 540px"></div>
<script type="module">
  import { CleoPlayer } from './app/cleo-embed.js'

  const player = await CleoPlayer.mount(document.getElementById('twin'), { src: './app/index.html' })
  console.log(player.info.scenes, player.info.scene)

  // What the user clicks in the application.
  player.onPick(hit => {
    if (hit) console.log(hit.node.path, hit.point)
  })

  // Find nodes, read and write them.
  const pumps = await player.find({ group: 'pumps' })
  await player.set(pumps[0].path, 'visible', false)
  const { position } = await player.get('Building/Lobby/Camera Spot', 'position')

  // Move the camera.
  await player.camera.flyTo({ position: [12, 8, 20], target: [0, 2, 0], seconds: 1.5 })

  // Talk to the application's scripts.
  player.on('Alarm', payload => console.log('alarm', payload))
  await player.emit('Highlight', { id: 'P-3' })
</script>
```

`CleoPlayer.mount` makes the frame, waits for the application to load and answers once it does. A page that makes its own
frame passes it to `CleoPlayer.connect(frame)` instead. Every call returns a promise; a call the application refuses
rejects with the reason.

| Call | Does |
|---|---|
| `scenes()`, `scene()` | The application's scenes; the running one |
| `loadScene(name)`, `preloadScene(name)` | Switch scenes; build one ahead so the switch is instant |
| `find(select)` | The nodes a selector names, each `{ id, path, name, type }` |
| `get(node, ...paths)` | Properties of one node by dotted path: `position`, `light.intensity`, `variables.temp.value` |
| `set(node, path, value)` | Write one property of one node |
| `setVisible(node, visible)` | Show or hide a node and everything under it |
| `camera.get()`, `camera.set({ position, target })`, `camera.flyTo({ position, target, seconds })`, `camera.use(node)` | The active camera. One a Camera Rig drives (an orbit camera, a walk) is moved through its rig, which then turns about the target |
| `pick(x, y)` | What is under a point of the frame, in CSS pixels from its top left: the node, the point hit and its distance; on an Element Model, the part (`element`); on a [Point Cloud](../studio/point-clouds.md), the point's colour, intensity and class (`scanPoint`); on a [Volume Scan](../studio/volume-scans.md), the value there, its unit and the label (`volumePoint`) |
| `onPick(fn)`, `onHover(fn)` | What the user clicks; what is under the pointer as it changes |
| `emit(name, payload)`, `on(name, fn)` | Events to and from the application's scripts |
| `onSceneChange(fn)` | Each scene that starts |
| `pause()`, `resume()`, `setTimeScale(value)` | The application's clock |
| `capture({ maxSize, format })` | An image of the view, base64 |
| `data.push(source, records)`, `data.auth(source, token)` | Live data the page holds, and a source's sign-in token |
| `elements.find(model, text)`, `elements.properties(model, element)` | An [Element Model](../studio/elements.md)'s parts, by GlobalId, name or type, and one's property sets |
| `elements.color(model, elements, rgb)`, `elements.setVisible`, `elements.highlight`, `elements.ghost`, `elements.isolate`, `elements.clear` | How its parts look: colour, show, highlight, ghost, show only some, or all as imported |
| `destroy()` | Stop talking to the application, and remove the frame `mount` made |

A node is named by its **path** from the scene root, names joined by `/` (`'Building/Floor 2/Pump'`; the second of
two children with one name is `Pump#1`), or by an object: `{ id }`, `{ path }`, `{ name }` or `{ group }`. A name or
a group may match several nodes: `find` lists them, and a call that needs one node refuses.

## The application's side

The page and the application's scripts share the **`page`** event channel:

```ts
import { Node, Events } from 'cleo'
import { onEvent } from 'cleo/decorators'

export default class PumpStation extends Node {
  // The page's player.emit('Highlight', { id }) arrives here.
  @onEvent('page:Highlight')
  highlight(payload: { id: string }) {
    this.find(payload.id)?.setGroups(['highlighted'])
  }

  onPressureLost(pump: Node) {
    // Reaches the page's player.on('Alarm', ...).
    Events.emit('page:Alarm', { pump: pump.name, at: Date.now() })
  }
}
```

A payload crosses as plain data: numbers, strings, booleans, arrays and objects of them. A node in it arrives as its
`{ id, path, name, type }`; anything else that is not plain data arrives as its kind's name.

## Security

- Only the pages listed under **Allowed pages** get an answer. List each origin exactly as the browser reports it:
  scheme, host and port (`https://dashboard.example.com`, `http://localhost:5173`). `*` allows any page, for testing.
- The application answers only the page that said hello, and sends nothing anywhere else.
- **What the page may do** switches off whole kinds of calls: a page that should only watch needs none of them.
  Reading the scene and picking are always allowed.
- A token a data source signs in with is never published with the application: the page hands it over with
  `data.auth(source, token)`.

Embedding needs a player built for it (player contract 92). An application published before keeps working on its own page;
publish it again to embed it.
