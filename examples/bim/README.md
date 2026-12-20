# BIM Viewer

Six IFC models, each in a scene of its own: a duplex, an office building, an institute, a dental clinic, a digital hub and a bridge. Point at the model and the element under the pointer lights up; click it for its card: its class, level, GlobalId and every property set with units, with buttons to focus, hide, isolate and X-ray round it. The browser shows or hides each level and element type, finds elements by name, class or GlobalId, and switches between shaded, edges, flat and X-ray. Measure distances on the model, and switch models from the bar.

A Cleo project folder: open it in the Cleo desktop app (Project ▸ Open Folder…), and what you change is what
git sees. See [examples/README.md](../README.md) for how the examples are kept: their binary data
(`npm run examples:fetch`), their tests (`npm test` here), and publishing a change.
