# Basis Universal encoder (vendored)

The WebAssembly encoder from [Basis Universal](https://github.com/BinomialLLC/basis_universal) **v2.50** (tag `v2_50`,
2026-08-03), copied unmodified from `webgl/encoder/build/` (the single-threaded build: the threaded one needs
cross-origin isolation). Apache-2.0: see `LICENSE` and `NOTICE` beside this file.

Studio's publish runs it in the project worker (`../ktx2Textures.ts`) to encode a texture as KTX2, ETC1S or UASTC.
It never ships in a published application: the player carries only the transcoder (engine
`src/graphics/ktx2/basis/`), from the same release.

| File | Bytes | SHA-256 |
|---|---|---|
| `basis_encoder.js` | 103,878 | `d225ce1e7012609bcfbe338351c8778d95eb1c19d404314d513b2b2df94a6ffb` |
| `basis_encoder.wasm` | 3,287,321 | `48d4e39ccaa1e290a17d00c13b353a728227bb439108d5e6c944fe6ab80552db` |

Update it together with the transcoder, to the same tag.
