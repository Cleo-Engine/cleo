import { defineConfig, mergeConfig } from 'vite'
import react from '@vitejs/plugin-react'
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import type { Plugin } from 'vite'
// @ts-expect-error -- a plain .mjs; it has no declarations. Needed here only for the worker pass below,
// which does not inherit the top-level plugins the shared engine config contributes.
import { glslRaw } from '../../tools/viteGlsl.mjs'
import engineConfig from '../../vite.config'
import { agentBridgeDiscoveryPlugin, appKitAlias, crossOriginIsolationPlugin, nagaAssetsPlugin } from '../app-kit/vite.preset'
import { buildVersionDefines } from './buildVersion'
import { fillGamePage } from '../../src/core/screens/cleoPage'

const ENGINE_ROOT = path.resolve(__dirname, '../..')

/** The Creator's dev server, proxied at /creator/ (see `server.proxy`). */
const CREATOR_PORT = process.env.CLEO_CREATOR_PORT ?? 8081
/**
 * What /creator/ answers while that server is not running. It has its own Close: in the desktop app the
 * window has no OS frame (the Creator's menu bar is its title bar), and this page has no menu bar.
 */
const CREATOR_NOT_RUNNING = `<!doctype html><meta charset="utf-8"><title>Cleo Creator</title>
<body style="margin:0;height:100vh;display:grid;place-items:center;background:#1e1e1e;color:#ddd;font:14px system-ui,sans-serif">
<div style="max-width:32rem;line-height:1.5"><h2 style="margin:0 0 .5rem">Cleo Creator is not running</h2>
<p>Its dev server (port ${CREATOR_PORT}) is started separately. From the repo root run
<code>npm run creator:serve</code>, then reload this window.</p>
<button onclick="window.cleoDesktop && window.cleoDesktop.window ? window.cleoDesktop.window.close() : window.close()"
 style="font:inherit;color:inherit;background:#333;border:1px solid #555;border-radius:4px;padding:.25rem .75rem;cursor:pointer">Close this window</button></div>`

/**
 * A build leaves out public/examples and public/prefabs: the local gallery (tools/examples/gallery.mjs) and the local
 * prefab catalogue (tools/prefabs/pack.ts) are for the dev server, and a built editor downloads both from their
 * releases (utils/examples.ts, features/prefabs/catalogBase.ts). Without this, a checkout that ever ran studio:dev
 * would copy several hundred MB of bundles into dist/, and so into a local desktop build.
 */
function withoutLocalExamples(): Plugin {
  let outDir = ''
  return {
    name: 'cleo:without-local-examples',
    apply: 'build',
    configResolved(config) { outDir = path.resolve(config.root, config.build.outDir) },
    closeBundle() {
      for (const local of ['examples', 'prefabs']) fs.rmSync(path.join(outDir, local), { recursive: true, force: true })
    },
  }
}

/**
 * The dev server's prefabs come from this checkout, as its examples do: as it starts, the local prefab catalogue
 * (public/prefabs, which the Prefabs tab of a dev Studio reads) is brought up to the prefab folders (prefabs/<slug>/)
 * by tools/ensurePrefabs.mjs, which packs only what changed. In the background, because packing runs Studio's own
 * packer under vite-node and takes minutes: the server is up at once, and the tab lists a new pack on its next search.
 * CLEO_LOCAL_PREFABS=0 skips it.
 */
function localPrefabs(): Plugin {
  return {
    name: 'cleo:local-prefabs',
    apply: 'serve',
    configureServer(server) {
      if (process.env.CLEO_LOCAL_PREFABS === '0' || process.env.VITEST) return
      const child = spawn(process.execPath, [path.join(ENGINE_ROOT, 'tools', 'ensurePrefabs.mjs')], { cwd: ENGINE_ROOT, stdio: 'inherit' })
      child.on('error', e => server.config.logger.warn(`[prefabs] ${e.message}`))
      server.httpServer?.once('close', () => { if (child.exitCode === null) child.kill() })
    },
  }
}

/**
 * Play in window's page (play.html) opens on the splash a published application does (src/core/screens/cleoPage.ts),
 * with Studio's own copy of Cleo's logo. The application's name and version are not known until its pack is read: the
 * player (boot.tsx) then puts up the screen with them in place of this one.
 */
function playPageSplash(): Plugin {
  let base = '/'
  return {
    name: 'cleo:play-page-splash',
    configResolved(config) { base = config.base },
    transformIndexHtml: {
      order: 'pre',
      handler(html, ctx) {
        if (path.basename(ctx.filename) !== 'play.html') return html
        return fillGamePage(html, { name: 'Cleo Game', version: '' },
          { logo: base + 'brand/logo.png', logoPixels: base + 'brand/logo-pixel.png' }, base + 'brand/outfit.ttf')
      },
    },
  }
}

// The shared engine config (../vite.config.ts) contributes the shader plugin and the `cleo` ->
// ../src/cleo.ts alias, so the dev server, this build, the player build and both test suites resolve and
// transform engine source identically. Everything below is editor-specific.
export default mergeConfig(engineConfig, defineConfig({
  // `@cleo/app-kit/...` -> the shared app-kit's source (see ../app-kit/vite.preset.ts).
  resolve: { alias: appKitAlias },

  // app-kit/desktop/main.js serves applications/studio/dist over app://studio and resolves "/assets/..." against the origin
  // root; Firebase rewrites ** -> /index.html. Both need root-absolute asset URLs.
  base: '/',

  // Feeds src/version.ts, which renders the version on the splash screen and project launcher.
  // buildVersionDefines() already JSON.stringify()s its values, which is exactly what `define` wants.
  define: buildVersionDefines(),

  // glslRaw() comes from the shared engine config; react() and nagaAssets() are the editor-only pair.
  // Cross-origin isolated (see crossOriginIsolation): the physics worker's replies go through shared memory.
  // agentBridgeDiscovery() is dev-only: it lets the page find a running Cleo MCP server (applications/mcp).
  plugins: [crossOriginIsolationPlugin(), react(), nagaAssetsPlugin('/'), agentBridgeDiscoveryPlugin(), withoutLocalExamples(), localPrefabs(), playPageSplash()],

  worker: {
    // Both project workers are ES modules (see workers/*Client.ts, which pass { type: 'module' }); this
    // keeps dev and build agreed on that.
    format: 'es',
    // A worker is bundled by its OWN rollup pass, which inherits `resolve` but NOT the top-level
    // `plugins` -- including the ones merged in from the shared engine config. importWorker imports the
    // `cleo` barrel, so without repeating glslRaw() here the build hands a `.wgsl` file straight to
    // rollup's JS parser -- and the error names channelPack.wgsl, not the missing plugin. react() and
    // nagaAssets() are deliberately not repeated: no JSX and no asset emission happens inside a worker.
    plugins: () => [glslRaw()],
  },

  server: {
    port: 8080,
    // app-kit/desktop/main.js loads http://localhost:8080 in dev (HOSTED_APP.devUrl). Fail loudly rather than drifting to 8081.
    strictPort: true,
    // Opening a browser is the `start` script's job (`vite --open`), not the config's: a build,
    // a preview or a scripted dev server must not spawn one.
    fs: {
      // The engine source and the `cleo` -> ../dist link both live outside editor/. Already covered
      // by the default workspace root (Engine/ has .git), stated explicitly so a checkout without .git
      // -- a release tarball, say -- still serves them.
      allow: [ENGINE_ROOT],
    },
    // Cleo Creator lives at /creator/ on this origin (its own dev server, 8081, serves under that base),
    // so the two apps share IndexedDB and the Creator library syncs into Studio. `ws` carries the
    // Creator's HMR when its client connects through here.
    proxy: {
      // CLEO_CREATOR_PORT: a Creator dev server on another port (a second checkout, a test pair).
      '/creator': {
        target: `http://localhost:${CREATOR_PORT}`, ws: true, changeOrigin: true,
        // `studio:dev` and `desktop:dev` start Studio alone, so the Creator is often not there: say how to
        // start it rather than answer with Vite's bare 500.
        configure: proxy => proxy.on('error', (_err, _req, res) => {
          if (!('writeHead' in res) || res.headersSent) return
          res.writeHead(502, { 'Content-Type': 'text/html; charset=utf-8' }).end(CREATOR_NOT_RUNNING)
        }),
      },
    },
  },

  build: {
    outDir: 'dist',
    emptyOutDir: true,
    // The engine compiles into one large chunk; the default 500 kB warning is pure noise here.
    chunkSizeWarningLimit: 8_000,
    rollupOptions: {
      input: {
        main: path.resolve(__dirname, 'index.html'),
        // Play in window: the application page Studio opens in a window (and a process) of its own. Built with
        // Studio, not with the published player (vite.player.config.ts), so it can never be a build
        // behind the engine Studio runs, and it loads any physics backend as Studio does.
        play: path.resolve(__dirname, 'play.html'),
        // The Creator library's storage frame: Cleo Creator on its own site (creator.cleoengine.com) embeds it to
        // reach this origin's library (app-kit creatorLibrary/frame.ts). Same site, so the frame shares storage.
        creatorLibrary: path.resolve(__dirname, 'creator-library.html'),
      },
    },
  },
}))
