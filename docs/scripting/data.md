# Live data from scripts

The application's data sources (Studio's Data Source assets, see [Live data](../studio/data.md)) are open to scripts
through `Data`: the latest reading of every thing a source reports, each new reading as it arrives, and a way to
feed a source yourself. Most twins need no script at all — a Data Binding writes readings into the scene — but a
script decides what bindings cannot: raise an alarm, open a valve's panel, log a trend.

```ts
import { Node, Data, type DataRecord } from 'cleo'

export default class PumpAlarm extends Node {
  /** Above this, the pump's beacon flashes. */
  public limit: number = 80

  onStart() {
    // Each new reading of the source, at the frame's event flush. Stops by itself when the node goes.
    this.listen('data:Plant sensors', (record: DataRecord) => {
      if (record.key === this.name && Number(record.values.temp) > this.limit) this.find('Beacon')?.setGroups(['alarm'])
    })
  }

  onUpdate() {
    const temp = Data.get('Plant sensors', this.name, 'temp')   // the latest value, or undefined
  }
}
```

A source is named as in Studio. A record is `{ key, time, values }`: which thing, when (milliseconds since 1970),
and its values by field name.

| Call | Does |
|---|---|
| `Data.latest(source, key?)` | The latest record of thing `key`, or of any thing; null before one arrives |
| `Data.get(source, key, field)` | One value of thing `key`'s latest record |
| `Data.keys(source)` | Every thing the source has reported |
| `Data.history(source, key)` | Thing `key`'s last records, oldest first |
| `Data.status(source)` | `connecting`, `open`, `reconnecting`, `waiting` (for the page), `closed`, `error` or `idle` |
| `Data.on(source, fn)` | Called with each new record; keeps the source open. Returns the function that stops it |
| `Data.hold(source)` | Keep the source open with no binding reading it. Returns the function that lets it go |
| `Data.push(source, message)` | Feed the source, as one of its messages would: a simulated feed, a test |
| `Data.auth(source, token)` | The token a source whose Auth is Token signs in with |

Each record is also an event on the `data` channel, named after its source: `this.listen('data:Plant sensors', …)`
or `@onEvent('data:Plant sensors')`. It arrives at the frame's event flush, after every node has updated.

A source opens when something reads it and closes a few seconds after nothing does. A token is never written into
the application: the page that embeds it hands it over (`player.data.auth(source, token)`), or a script does with
`Data.auth`.
