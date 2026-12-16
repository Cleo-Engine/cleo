# Writing an addon

This page is for developers adding an addon to Studio. It covers the addon's folder, the one module it imports, and
the asset-source contract that turns an online library into a dock tab. [Poly Haven](poly-haven.md),
[Sketchfab](sketchfab.md) and [ambientCG](ambientcg.md) are built this way, and their folders are the worked examples.
For using addons, see [Addons](addons.md).

Addons ship with Studio: an addon is code in Studio's source tree, built and released with it. Studio does not load
addons from elsewhere at run time.

## An addon is a folder

Every addon other than Studio's own lives in a folder of `applications/studio/src/addons/`. Studio finds it by its
`manifest.ts`, so adding an addon is adding a folder. Nothing else in Studio has to list it.

```
src/addons/myLibrary/
  manifest.ts   export default defineAddon({ ... })
  logo.svg      the official mark of the service it is built on (optional)
  addon.tsx     the module: what turning it on does
  source.ts     an asset source: search, details, download
  api.ts        the service's API, as the source reads it
```

Studio reads every manifest when it starts, because the dock keeps a place for the tabs of addons that are off. A
manifest therefore stays light: it imports only `../api/manifest` and its logo. Everything else is behind its `load`,
which Studio calls only when a project turns the addon on.

## The addon API

An addon imports one module of Studio, `src/addons/api` (its `manifest.ts` imports the light half,
`src/addons/api/manifest`). It may also import its own files and npm packages. `tests/addonBoundaries.test.ts` fails
on any other import, so what an addon may use is exactly what that module exports.

| Export | What it is |
|---|---|
| `defineAddon`, `imageLogo` | The manifest, checked; a logo from an image file in the folder |
| `AddonModule`, `AddonContext`, `AddonContributions`, `AddonPanelProps` | The module and what it is handed |
| `assetSourcePanel` | The dock panel of an asset source: Studio's browser, with the manifest's logo and label |
| `AssetSource` and the `Source*` types | The asset-source contract |
| `fetchWithProgress`, `inParallel`, `abortable`, `downloadedFile` | Downloading, with progress, size checks and cancelling |
| `unzipArchive`, `safeArchivePath` | Reading a ZIP download safely into the files the importers take |
| `capModelTextures`, `browserCodec` | Reducing a model's textures after a download |
| `DownloadError`, `ArchiveError`, `SignInRequiredError`, `SourceUnavailableError` | The errors Studio knows how to show |

## The manifest

```ts
import { defineAddon, imageLogo } from '../api/manifest'
import logo from './logo.svg'

export default defineAddon({
  id: 'my-library',
  name: 'My Library',
  description: 'What it brings, in one or two sentences, as Project ▸ Addons shows it.',
  version: '1.0.0',
  author: 'Cleo',
  category: 'editor',
  docPage: 'studio/my-library',
  defaultOn: false,
  experimental: true,
  panels: [{ id: 'browser', title: 'My Library', docPage: 'studio/my-library', dock: 'bottom', renderer: 'always' }],
  logo: imageLogo(logo),
  load: () => import('./addon').then(m => m.default),
})
```

| Field | What it does |
|---|---|
| `id` | Lowercase words and dashes. It names the addon in Project Settings and its dock tabs (`addon:<id>:<panel>`). |
| `category` | The group Project ▸ Addons lists it under: `editor` (Studio) or `ai`. |
| `docPage` | Its page under `docs/`, opened by the book button beside it. The page must exist. |
| `defaultOn` | Whether a new project starts with it on. An addon that reaches an online service starts off. |
| `experimental` | Shows the flask label: it works, but may change. |
| `requires` | The ids of addons it runs on. It is off while any of them is off. |
| `panels` | Its dock tabs. `dock` is where a tab first opens; `renderer: 'always'` keeps it mounted while hidden, which a browser that starts drags needs. Each title needs a row in the panel table of [The interface](interface.md). |
| `logo` | The official mark of the service it is built on, unchanged. Leave it out for anything else. |
| `network` | Servers it reads that send no CORS headers. See [Servers a page cannot read](#servers-a-page-cannot-read). |
| `load` | Imports the module. |

## The module

`addon.tsx` exports an `AddonModule`. Studio calls `activate(context)` when the addon is turned on and
`deactivate(reason)` when it is turned off or the project closes. `activate` returns what the addon brings: its asset
sources, the components of the panels its manifest declares, and components for Studio's slots (an item in the status bar, a
side panel, a background service).

```tsx
import { assetSourcePanel, type AddonModule } from '../api'
import manifest from './manifest'
import { createMyLibrarySource } from './source'

const addon: AddonModule = {
  activate: context => {
    const source = createMyLibrarySource(context)
    return { assetSources: [source], panels: { browser: assetSourcePanel(source, manifest) } }
  },
}

export default addon
```

The context carries:

- `settings` and `saveSettings(next)` — the addon's own settings in the project, saved with it. Read them through a
  parser that keeps only values it understands, since a project may hold anything there.
- `fetch(url, init)` — `fetch` for a GET, through the desktop app for the hosts the manifest declares.
- `projectId` — the open project.

## An asset source

An `AssetSource` is an online library. Studio does everything around it: the browser, drags onto the viewport and the
Assets explorer, the progress card, the model import wizard, materials and skies, provenance, credits on Publish and
downloading missing files again. The source answers five questions.

- **`categories(kind)`** — the categories of a kind, with counts when known.
- **`search(query)`** — a page of cards. The query carries the kind, the words, a category, an order, the source's own
  filters, and `offset` and `limit`. Return `total` when the source knows how many match, or `more` when it only knows
  that more follow. A source that pages on its server sets `pageSize` to its page; one that reads its whole catalogue
  once (Poly Haven) pages it itself.
- **`details(kind, id)`** — the detail pane: a larger preview, the asset's page, its license and authors, a few facts,
  and its `variants` (the downloads to choose from, with their sizes) and the one to start on.
- **`download(request, onProgress, signal, credentials?)`** — the files of one variant, normalised for the importers:
  - a model is its files (a glTF with its buffers and images, or an OBJ with its `.mtl` and images), each with a
    `relativePath` under a folder named for the asset. `normalizeSize: false` says the model is already in metres;
  - a material is one image per map slot (`baseColor`, `normal` in OpenGL style, `orm` or `roughness`, `metallic`
    and `occlusion`, `displacement`, `emissive`, `opacity`), and the size one repeat covers when the source knows it;
  - an HDRI is one equirectangular panorama, a Radiance `.hdr` or an OpenEXR `.exr`.

  Return the variant actually downloaded when it differs from the one asked for. A download of the same asset and
  variant must give files of the same names, because that is how Studio puts back an image a project has lost.
- **`preferredVariant(kind)` and `rememberVariant(kind, variant)`** — the variant a download starts on, kept in the
  addon's settings.

Optional members: `sorts(kind)` lists the orders the source offers (the first is the default, `relevance` is used
while there are search words), `filters(kind)` adds its own narrowings, and `account` makes downloads need the user's
key. With an account, `account.verify(token)` checks a pasted key, Studio keeps it on the computer only, and
`download` receives it as `credentials`. Throw `SignInRequiredError` when the key is missing or refused, and Studio asks
again.

### Downloading

Pass `fetchWithProgress` the size the source gave (`expectedBytes`), so a download cut short is refused before an
importer sees it, and report its bytes to `onProgress`. Hand the `signal` to every request, so the progress card's
cancel button works. A ZIP goes through `unzipArchive`, which refuses paths that climb out of the folder and archives
that unpack too large, and keeps only the files its `keep` pattern names.

### The AI agent

A source is the agent's too, with nothing more to write: while its addon is on, the agent's `asset_search` searches it
alongside the others and `asset_import` downloads from it through the same ingest as the browser, with no window and no
sign-in prompt. Two things make that work well:

- give each card its `license` in `search`, so the agent's list can leave out licences an application may not be sold with
  (without it, the license in `details` is checked at download);
- give each variant its `bytes` in `details`, so the agent's size limit can refuse an oversized download before it
  starts.

### Licenses and credits

`details` gives each asset's license: its name and text, whether it asks for credit and whether it allows commercial
use, changed versions and other licenses. Studio copies it into the asset's provenance, and a publish writes the credit
of each asset the application ships. The source's `credit` is the line the browser shows at its foot; some services' terms
require one.

## Servers a page cannot read

Studio in a browser can only read a server that allows it with CORS headers. When a service's servers do not, the
manifest names them:

```ts
network: { hosts: ['api.example.com', 'downloads.example.com'], desktopOnly: true },
```

In the desktop app, `context.fetch` sends requests for those hosts (and their subdomains) through the app itself. The
app follows redirects only over https, only to the hosts declared, and never to an address on the user's network. It
sends no cookies and passes only the `Accept`, `Authorization` and `Range` headers, dropping `Authorization` when a
redirect leaves the host. In a browser such a request rejects with `SourceUnavailableError`. With `desktopOnly`,
`assetSourcePanel` shows a note in a browser instead of the browser, and Project ▸ Addons marks the addon with a
monitor. Card images are plain `<img>` elements, which need no CORS.

## Checklist

- A docs page at the manifest's `docPage`, and a row for each panel title in [The interface](interface.md).
- The service's logo unaltered, and a line for it in `ATTRIBUTIONS.md`, with the service's terms of use.
- Tests against answers captured from the service, trimmed, in `tests/fixtures/<addon>/`. See
  `tests/ambientCgSource.test.ts`, which fakes the service with them and a small ZIP.
- Run `tests/addonBoundaries.test.ts`, `tests/projectFeatures.test.ts` and `tests/docTooltips.test.ts`.
