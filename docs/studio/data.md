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
| **Field** | The value it writes. |
| **Property** | What it writes into, by its path: `visible`, `position`, `light.intensity`, `model.material.properties.baseColor`, a UI Text's `text`, a variable's `variables.temp.value`. Writing to elements: `color`, `visible` or `highlight`. |
| **Enabled** | It writes. Off: it leaves the nodes as they are. |
| **Writes to** | **Its parent** (where it is put, the usual case), **A node** it names, or **Matching nodes**: every node whose name or variable equals a record's key, each written from its own record. |
| **Node** | With **A node**: the node it writes to. |
| **Key** | With its parent or a node: the thing whose readings it writes (a record's key). Empty: the latest reading of any thing. |
| **Match in** | With matching nodes: look for them **Under a node** (its descendants), in **A group**, or among the **Elements of a model** (an [Element Model](elements.md)'s parts). |
| **Under** | The node whose descendants are matched, or the Element Model whose elements are. Empty: the binding's parent. |
| **Group** | The group whose nodes are matched. |
| **Match by** | What a node is matched to a key by: its **Name**, or one of its **Variable**s (an id kept on each node). An element: its **Element id** (GlobalId), **Element type**, or an **Element property** (`Pset_Pump.Tag`). |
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
