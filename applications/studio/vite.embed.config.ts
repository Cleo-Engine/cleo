import { defineConfig } from 'vite'
import path from 'node:path'

/**
 * cleo-embed.js: the script a web page uses to embed a published application and drive it (src/player/embed/sdk.ts),
 * built after the player (`npm run build:player`) into the same folder, public/player/. Publish copies it beside an
 * application published with Options ▸ Project ▸ Publishing ▸ Embedding on.
 *
 * One self-contained ES module: it shares nothing with the player's chunks (the protocol it speaks is plain data,
 * src/player/embed/protocol.ts, bundled in), so a page loads it without the application.
 */
export default defineConfig({
  publicDir: false,
  build: {
    outDir: path.resolve(__dirname, 'public/player'),
    // The player's own build has just filled this folder.
    emptyOutDir: false,
    target: 'es2020',
    sourcemap: false,
    lib: {
      entry: path.resolve(__dirname, 'src/player/embed/sdk.ts'),
      formats: ['es'],
      fileName: () => 'cleo-embed.js',
    },
  },
})
