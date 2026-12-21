# Scientific Visualization

Three kinds of measured data, each in a scene of its own: twenty heart MRI scans with the left atrium labelled, an airborne lidar survey, and Gaussian splat captures, the last two loaded from their addresses as the scene opens. Each scene has a probe that reads the data under the pointer, a measuring tool and labels you pin on the data, and a panel for how it is drawn: slices, clipping and colour maps for the scans, classes and cuts for the cloud, cropping and colour for the captures.

A Cleo project folder: open it in the Cleo desktop app (Project ▸ Open Folder…), and what you change is what
git sees. See [examples/README.md](../README.md) for how the examples are kept: their binary data
(`npm run examples:fetch`), their tests (`npm test` here), and publishing a change.
