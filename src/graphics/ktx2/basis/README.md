# Basis Universal transcoder (vendored)

The WebAssembly transcoder from [Basis Universal](https://github.com/BinomialLLC/basis_universal) **v2.50**
(tag `v2_50`, 2026-08-03), copied unmodified from `webgl/transcoder/build/`. Apache-2.0: see `LICENSE` and
`NOTICE` beside this file, which ship with it.

It converts a KTX2 texture encoded as ETC1S or UASTC into the block format the GPU samples (BC1/3/4/5/7, ETC2/EAC,
ASTC 4x4) or into RGBA8. The engine never imports these files: `src/graphics/ktx2/basisTranscoder.ts` runs them in
workers from URLs the host hands it (Studio and the player import them with Vite's `?url`).

| File | Bytes | SHA-256 |
|---|---|---|
| `basis_transcoder.js` | 50,538 | `720dd9bd09c7cada6d87f1b7b70cec713df04da88cd641ac3212559353834dc8` |
| `basis_transcoder.wasm` | 1,060,846 | `a0f65d4a30ecb3269d01ead7d0a3477d2b0208146d083625a90623f473f6c139` |

To update: download both files from the new tag's `webgl/transcoder/build/`, replace them, update this table and
the version in ATTRIBUTIONS.md, and run `tests/ktx2Transcode.test.ts`, which transcodes the fixtures in
`tests/fixtures/ktx2/` with them.
