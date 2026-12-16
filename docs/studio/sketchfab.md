# Sketchfab

The Sketchfab addon *(experimental)* brings [Sketchfab](https://sketchfab.com)'s downloadable models into Studio as an
[asset source](asset-sources.md). Its **Sketchfab** dock tab searches them, and dragging a card onto the viewport or the
Assets explorer downloads, imports and places the model. It is an Editor addon, off until a project turns it on in
Project ▸ Addons or the new-project dialog.

Anyone can browse. Downloading needs a Sketchfab account: the first download asks for your
[API token](#signing-in). Each model is published under its own license, chosen by its author. Most ask that you
credit them, and some forbid selling an application that uses them or sharing a changed version; the browser shows which, and
a publish writes the credits into the application. The tab always shows "Models provided by Sketchfab", as Sketchfab's API
terms ask.

## The Sketchfab tab

Sketchfab's downloadable models in a dock tab beside the Logger and Assets. See [The browser](asset-sources.md#the-browser)
for its controls. Searching runs on Sketchfab's servers, 48 models at a time, and scrolling to the end loads more.
Sketchfab hides age-restricted models from searches.

- **Category** — one of Sketchfab's 18 categories.
- **License** — one license only (Sketchfab filters by one at a time). The licenses that allow the most come first.
- **Size** — models of at most 10k, 50k, 100k or 500k triangles. Many Sketchfab models are scans or film assets of a
  million triangles or more; a real-time prop is usually well under 50k.
- **Animation** — only animated models, or only models without animation.
- **Order** — most liked, most viewed, newest, or Sketchfab's best match while there is a search.

A card with a warning triangle has a license that limits the application: not for commercial use, no changed versions, or
editorial only. The details list the model's triangles, vertices, textures (and the largest one's size), materials,
animations, the download's size and when it was published.

The tab shows only while the project has the addon on, and hides while an application plays and in Options mode, like the
Logger.

## Signing in

Downloads go through your own Sketchfab account, with its API token.

1. Sign in on sketchfab.com and open **Settings ▸ Password & API** (the sign-in window links there).
2. Copy the **API token** and paste it into Studio's sign-in window.

Studio checks the token with Sketchfab and keeps it on this computer, never in the project. See
[Signing in](asset-sources.md#signing-in) for where it is kept and how to sign out. A token is good until you make a
new one on Sketchfab; the next download then asks for the new one.

An [AI agent](ai-agent-link.md#asset-sources) can search Sketchfab without your token, but downloads for it only once
you have signed in here. It never opens the sign-in window itself.

## What a model becomes

Sketchfab hands each model over as a glTF in a ZIP, with the textures it was uploaded with. Studio unpacks it, reduces
its textures to the size picked, and opens the [model import wizard](models-and-materials.md#the-review-modal).

- **Textures** — the detail pane offers the original textures (their largest size in brackets) or the same reduced to
  at most 4K, 2K or 1K, and only sizes smaller than the model's largest. A reduced texture keeps its shape and its
  format, PNG or JPEG. 2K is the default: an 8K upload costs a sixteenth of the memory, and a prop still reads up
  close. The provenance and the credits note the reduction.
- **Normalize size** starts on in the wizard, since Sketchfab's models come at any scale. Their root carries the
  turn Sketchfab adds to every glTF, which the importer bakes in.
- **Animations** — a model's animations come in with it, as with any glTF.

## Licenses

Each model's license shows on its card's tooltip, in its details and in its Provenance. Studio knows Sketchfab's ten:

| License | Credit | Commercial use | Changed versions |
|---|---|---|---|
| **CC0 Public Domain** | Not required | Allowed | Allowed |
| **CC Attribution** (CC BY 4.0) | Required | Allowed | Allowed |
| **CC Attribution-ShareAlike** (CC BY-SA 4.0) | Required | Allowed | Under the same license |
| **CC Attribution-NoDerivs** (CC BY-ND 4.0) | Required | Allowed | Not to be shared |
| **CC Attribution-NonCommercial** (CC BY-NC 4.0) | Required | Not allowed | Allowed |
| **CC Attribution-NonCommercial-ShareAlike** (CC BY-NC-SA 4.0) | Required | Not allowed | Under the same license |
| **CC Attribution-NonCommercial-NoDerivs** (CC BY-NC-ND 4.0) | Required | Not allowed | Not to be shared |
| **Free Standard** / **Standard** | Not required | Allowed | Allowed |
| **Editorial** | Not required | News and events of public interest only | — |

An application that ships a NonCommercial model may not be sold or earn money while it does. A NoDerivs model should ship as
downloaded: pick **Original textures** for it, since reducing them changes it. The [Publish window](publishing.md#checking-the-settings)
warns about both, and about editorial models, for whatever the application ships. **Options ▸ Project ▸ Credits** lists every
downloaded model, and a publish writes the [credits](publishing.md#credits) of the ones the application ships beside it.

## Settings

The addon remembers one thing per project, with the project's other addon settings, so it travels with it. The
account does not: it stays on the computer you signed in on.

| Setting | What it does |
|---|---|
| **Textures** | The texture size a download starts on: the last one picked in a detail pane. A new project starts on 2K. |

## Network

The addon talks to `api.sketchfab.com` for searches, models, categories and licenses, `media.sketchfab.com` for the
card images, and the short-lived download link Sketchfab gives for each download, which is used at once and never
kept. Only the download request (and the check when you sign in) carries your API token; the download link carries its
own and gets none of yours.
