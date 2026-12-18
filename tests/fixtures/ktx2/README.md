# KTX2 fixtures

Encoded with the Basis Universal v2.50 encoder (`webgl/encoder/build/basis_encoder.js`, not vendored: Cleo ships only
the transcoder) from one synthetic 256x128 image, with a full mip chain (9 levels) and linear transfer:

- red rises left to right, green top to bottom, blue is a 16-texel checker, so an orientation error shows at a corner;
- the `alpha` files add an alpha ramp left to right (`setCheckForAlpha`).

| File | Mode | Supercompression |
|---|---|---|
| `gradient-uastc.ktx2`, `gradient-alpha-uastc.ktx2` | UASTC LDR 4x4, quality 128, no RDO | Zstandard |
| `gradient-etc1s.ktx2`, `gradient-alpha-etc1s.ktx2` | ETC1S, quality 128 | BasisLZ |
| `gradient-1024-etc1s.ktx2` | ETC1S, quality 128, at 1024x512 (11 levels; the blue checker 64 texels), for streaming at several levels | BasisLZ |
