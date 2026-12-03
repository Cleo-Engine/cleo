# WebGPU and WebGL2 API constraints on render-to-texture (for Cleo render targets)

Scope: what the APIs allow, forbid and cost when an engine renders scene views into textures that materials, UI and scripts then sample. Primary backend is WebGPU in Electron 45 (Chromium 156, Dawn on D3D12 on Windows). The fallback is WebGL2. Status is as of 2026-12-03. WebGPU spec text was read from the Editor's Draft at https://gpuweb.github.io/gpuweb/ (downloaded 2026-12-03). Section numbers below refer to that draft.

## 1. Texture formats: what is colour-renderable, blendable, filterable and multisampleable (core vs features; WebGL2), and the HDR capture choice

### Takeaway
In core WebGPU, `rgba16float` is the only HDR colour format that is renderable, blendable, filterable, multisampleable and resolvable with no optional feature. It costs 8 B/px and keeps alpha. `rg11b10ufloat` costs half the memory (4 B/px) but has no alpha and needs `"rg11b10ufloat-renderable"` (or `"texture-formats-tier1"`) to be a render target. The 32-bit float formats are renderable but never multisample-resolvable, and they are filterable or blendable only through features. In WebGL2 every float render target needs `EXT_color_buffer_float` (or `EXT_color_buffer_half_float` for 16F). RGB16F is never renderable. Linear filtering of 32F needs `OES_texture_float_linear` and 32F blending needs `EXT_float_blend`.

### Cited Findings
**WebGPU capability table (spec §26.1.1, "Plain color formats")**
- Every supported plain colour format supports COPY_SRC, COPY_DST and TEXTURE_BINDING. The table's "render target pixel byte cost" and "component alignment" columns are used to validate `maxColorAttachmentBytesPerSample`. — [WebGPU spec §26.1.1](https://gpuweb.github.io/gpuweb/#plain-color-formats)
- Rows from the table. Column order: RENDER_ATTACHMENT / blendable / multisampling / resolve / storage (write-only, read-only, read-write) / copy footprint / RT pixel byte cost. "CFL" means the capability needs `"core-features-and-limits"`, which every core (non-compatibility) device has. — [WebGPU spec §26.1.1](https://gpuweb.github.io/gpuweb/#plain-color-formats)
  - `rgba8unorm`: ✓/✓/✓/✓; storage w ✓, r ✓, rw only with tier2; 4 B; 8 B.
  - `rgba8unorm-srgb`: ✓/✓/✓/✓; no storage at all; 4 B; 8 B.
  - `bgra8unorm`: ✓/✓/✓/✓; storage write-only only with `"bgra8unorm-storage"`; 4 B; 8 B.
  - `bgra8unorm-srgb`: ✓/✓/✓/✓; the format itself requires `"core-features-and-limits"`; no storage; 4 B; 8 B.
  - `rgba16float`: sample type "float" (filterable); RENDER ✓, blend ✓, multisampling and resolve ✓ with CFL; storage w ✓, r ✓, rw with tier2; 8 B; 8 B.
  - `r16float` and `rg16float`: render, blend, multisample and resolve all ✓.
  - `rgb10a2unorm`: ✓/✓/✓/✓; storage w/r only with tier1; 4 B; 8 B.
  - `rg11b10ufloat`: sample type "float" (filterable). Render, blend, multisample and resolve need `"rg11b10ufloat-renderable"`. Storage w/r needs tier1. 4 B footprint, but an **8 B** render-target pixel byte cost.
  - `r32float`: sample type "unfilterable-float" unless `"float32-filterable"`. RENDER ✓. Blend needs `"float32-blendable"`. Multisampling needs CFL. No resolve. Storage w/r/rw ✓. 4 B.
  - `rg32float`: RENDER ✓; blend needs `"float32-blendable"`; no multisampling; no resolve; 8 B.
  - `rgba32float`: RENDER ✓; blend needs `"float32-blendable"`; **no multisampling, no resolve**; storage w/r ✓, rw with tier2; 16 B; 16 B.

**WebGPU feature definitions**
- `"rg11b10ufloat-renderable"`: "Allows the RENDER_ATTACHMENT usage on textures with format "rg11b10ufloat", and also allows textures of that format to be blended, multisampled, and resolved." It also allows rg11b10ufloat as a `copyExternalImageToTexture()` destination. — [WebGPU spec §25.12](https://gpuweb.github.io/gpuweb/#rg11b10ufloat-renderable)
- `"float32-filterable"` makes r32float, rg32float and rgba32float filterable. `"float32-blendable"` makes the same three formats blendable. — [WebGPU spec §25.14–25.15](https://gpuweb.github.io/gpuweb/#float32-filterable)
- `"bgra8unorm-storage"`: "Allows the STORAGE_BINDING usage on textures with format "bgra8unorm"." — [WebGPU spec §25.13](https://gpuweb.github.io/gpuweb/#bgra8unorm-storage)
- `"texture-formats-tier1"` does four things — [WebGPU spec §25.19](https://gpuweb.github.io/gpuweb/#texture-formats-tier1):
  - It "Enables "rg11b10ufloat-renderable"".
  - It adds r16unorm, r16snorm, rg16unorm, rg16snorm, rgba16unorm and rgba16snorm with render, blend, multisample and read-only/write-only storage.
  - It adds render, blend, multisample and resolve to r8snorm, rg8snorm and rgba8snorm.
  - It adds read-only/write-only storage to many 8- and 16-bit formats, including r16float, rg16float, rgb10a2unorm and rg11b10ufloat.
- `"texture-formats-tier2"` enables tier1 and adds "read-write" storage on formats including rgba8unorm, rgba16float and rgba32float. — [WebGPU spec §25.20](https://gpuweb.github.io/gpuweb/#texture-formats-tier2)
- `"core-features-and-limits"` "Lifts extra validation rules that are specific to WebGPU "compatibility" mode". It is "always available when calling requestAdapter() with no arguments". The "core" feature level includes it. — [WebGPU spec §25.1](https://gpuweb.github.io/gpuweb/#core-features-and-limits)

**Depth formats**
- All depth/stencil formats support RENDER_ATTACHMENT and multisampling. Depth textures cannot use "filtering" samplers but can always use "comparison" samplers. — [WebGPU spec §26.1.2](https://gpuweb.github.io/gpuweb/#depth-formats)
- `depth24plus` has a 4-byte texel memory cost and is **not a valid texel copy source**, so it cannot go through `copyTextureToBuffer`. `depth16unorm` is a valid copy source. — [WebGPU spec §26.1.2](https://gpuweb.github.io/gpuweb/#depth-formats)

**Attachment limits**
- `maxColorAttachments` defaults to 8 (4 in compatibility mode). `maxColorAttachmentBytesPerSample` defaults to 32. — [WebGPU spec §3.6.2 limits](https://gpuweb.github.io/gpuweb/#limits)
- Chrome 120 allowed requesting up to 64 for `maxColorAttachmentBytesPerSample`. — [Chrome: What's New in WebGPU 120](https://developer.chrome.com/blog/new-in-webgpu-120)

**Chrome ship versions** ([WebGPU news index](https://developer.chrome.com/docs/web-platform/webgpu/news) unless noted)

| Item | Chrome |
|---|---|
| "Filterable 32-bit float textures" (float32-filterable) | 119 |
| float32-blendable ("32-bit float textures blending"); also texture view usage; experimental 16-bit normalized formats | 132 |
| "Remove float filterable texture types support as blendable" | 134 |
| `"core-features-and-limits"` | 139 |
| bgra8unorm read-only storage usage deprecated | 140 |
| "Extended texture format support capabilities" (texture-formats-tier1 and tier2, announced in the Chrome 142 post) | 142 |
| Texture component swizzle; bgra8unorm read-only storage usage removed | 143 |
| Transient attachments | 146 |
| srgb-linear and display-p3-linear colour spaces; unaligned texture compression | 155–156 |

The tier1/tier2 entry is also covered by [What's New in WebGPU 142](https://developer.chrome.com/blog/new-in-webgpu-142).
- Electron 45.0.0 ships Chromium 156.0.8078.48, Node 24.22.0 and V8 15.6.75.19, and was released 2026-10-21. — [Electron releases: v45.0.0](https://releases.electronjs.org/release/v45.0.0)

**WebGL2**
- `EXT_color_buffer_float` makes R16F, RG16F, RGBA16F, R32F, RG32F, RGBA32F and R11F_G11F_B10F colour-renderable. "The sized internal format RGB16F is not color-renderable in this extension." Further — [Khronos EXT_color_buffer_float](https://registry.khronos.org/webgl/extensions/EXT_color_buffer_float/):
  - Fragment outputs to these formats are not clamped.
  - RGBA/FLOAT becomes valid for readPixels and RGBA/UNSIGNED_BYTE does not.
  - "Multi-sample floating-point color renderbuffers may optionally be supported."
- `EXT_color_buffer_half_float` on WebGL2 makes RGBA16F, RG16F and R16F renderable and requires RGBA16F support. "The RGB16F format is not color-renderable." — [Khronos EXT_color_buffer_half_float](https://registry.khronos.org/webgl/extensions/EXT_color_buffer_half_float/)
- `OES_texture_float_linear` enables LINEAR and mipmapped-linear filtering of float textures. — [Khronos OES_texture_float_linear](https://registry.khronos.org/webgl/extensions/OES_texture_float_linear/)
- `EXT_float_blend` removes the INVALID_OPERATION that drawArrays/drawElements raise when blending into 32-bit float draw buffers. — [Khronos EXT_float_blend](https://registry.khronos.org/webgl/extensions/EXT_float_blend/)
- MDN WebGL best practices — [MDN WebGL best practices](https://developer.mozilla.org/en-US/docs/Web/API/WebGL_API/WebGL_best_practices):
  - "Float16-blending is always supported."
  - On many systems, attaching RGBA32F gives `FRAMEBUFFER_INCOMPLETE_ATTACHMENT`.
  - Three-channel formats are often emulated; "RGB8 in particular is often surprisingly slow... Prefer to use RGBA8".
- WebGL2 internal-format table — [webgl2fundamentals: data textures](https://webgl2fundamentals.org/webgl/lessons/webgl-data-textures.html):
  - RGBA8, SRGB8_ALPHA8 and RGB10_A2 are colour-renderable and filterable by default.
  - The half/float formats "are not marked as either color renderable and/or texture filterable by default"; these features "are available as optional extensions in WebGL2".
  - RGBA32F and R32F are neither renderable nor filterable by default.
  - The extracted table marks RGBA16F, R11F_G11F_B10F and RGB9_E5 as not renderable by default. The extraction lost a footnote column, so read this with care.

### Inferences
- **HDR capture default: `rgba16float`.** It needs no feature on any core WebGPU device, keeps alpha, blends, filters, does MSAA plus resolve, and has a write-only storage path for compute mips. It costs 8 B/px.
- **`rg11b10ufloat` is an opt-in memory optimisation**, worth using only when the adapter reports `rg11b10ufloat-renderable` or `texture-formats-tier1` and the target needs no alpha. Its 8-byte render-target cost means it saves VRAM but not MRT byte budget.
- **Memory arithmetic:**
  - A 1920×1080 target is 2,073,600 px:
    - rgba16float ≈ 15.8 MiB
    - rg11b10ufloat or rgba8unorm ≈ 7.9 MiB
    - rgba32float ≈ 31.6 MiB
  - A full mip chain adds about 1/3.
  - A 512² rgba16float target is 2 MiB, and a 512² six-face cube is 12 MiB (16 MiB with mips).
  - depth24plus adds about 4 B/px.
- **Avoid rgba32float captures.** They cannot use MSAA or resolve, blending and filtering are feature-gated, and they cost 16 B/px.
- **WebGL2 fallback chain:** RGBA16F when `EXT_color_buffer_float` or `EXT_color_buffer_half_float` is present (16F filtering and blending need no extension), otherwise RGBA8/SRGB8_ALPHA8 as LDR. Never RGB16F/RGB32F. Check `checkFramebufferStatus` after attaching, because extension presence does not guarantee completeness for every format/sample combination.

### Gaps
- The [Chrome news index](https://developer.chrome.com/docs/web-platform/webgpu/news) does not list ship versions for `rg11b10ufloat-renderable` or `bgra8unorm-storage`. The spec makes tier1 imply rg11b10ufloat-renderable, so in Chromium 156 it is available wherever tier1 is.
- I did not verify how often D3D12 adapters in Chrome expose `float32-blendable`, `texture-formats-tier1` or `rg11b10ufloat-renderable`. Read `adapter.features` at runtime.
- The `rgb9e5ufloat` row was not in the extracted table, so I cannot cite its capabilities. It is not a render-target candidate in WebGL2 either.

## 2. sRGB: -srgb render targets, viewFormats, WebGL2 SRGB8_ALPHA8, canvas format, and why the canvas texture is not a material texture

### Takeaway
`rgba8unorm-srgb` and `bgra8unorm-srgb` are fully renderable, blendable and multisampleable. One texture can be viewed as both srgb and non-srgb through `viewFormats`, which may cost performance. The canvas cannot be configured with an srgb format: use a non-srgb canvas format plus an srgb view. `getPreferredCanvasFormat()` returns `bgra8unorm` in Chromium on Windows and macOS and `rgba8unorm` on Android and Linux. The canvas texture expires every frame and by default has only RENDER_ATTACHMENT usage, so it cannot serve as a persistent material texture.

### Cited Findings
- `viewFormats` "Specifies what view format values will be allowed when calling createView()". The spec adds — [WebGPU spec §6.1 GPUTextureDescriptor](https://gpuweb.github.io/gpuweb/#dom-gputexturedescriptor-viewformats):
  - "Adding a format to this list may have a significant performance impact".
  - "on some systems any texture with a format or viewFormats entry including "rgba8unorm-srgb" will perform less optimally than a "rgba8unorm" texture which does not."
  - View-format compatible means equal, or differing only in the -srgb suffix, and the device must have "core-features-and-limits".
- Two formats are "copy-compatible" if they are equal or "differ only in whether they are srgb formats". `copyTextureToTexture` also requires COPY_SRC on the source, COPY_DST on the destination and equal sampleCount. — [WebGPU spec copyTextureToTexture](https://gpuweb.github.io/gpuweb/#dom-gpucommandencoder-copytexturetotexture)
- Supported canvas context formats are bgra8unorm, rgba8unorm and rgba16float. "Canvas configuration cannot use srgb formats like "bgra8unorm-srgb". Instead, use the non-srgb equivalent ("bgra8unorm"), specify the srgb format in the viewFormats, and use createView()". — [WebGPU spec §21.4](https://gpuweb.github.io/gpuweb/#canvas-configuration)
- `getPreferredCanvasFormat()` "Must only return "rgba8unorm" or "bgra8unorm"". — [WebGPU spec](https://gpuweb.github.io/gpuweb/#dom-gpu-getpreferredcanvasformat)
- MDN: without the preferred format "you may incur additional overhead, such as additional texture copies". — [MDN getPreferredCanvasFormat](https://developer.mozilla.org/en-US/docs/Web/API/GPU/getPreferredCanvasFormat)
- Chromium `GPU::GetPreferredCanvasFormat()` returns `RGBA8Unorm` on Android and Linux ("Interop of vulkan and GL has mesa driver bugs for BGRA format") and `BGRA8Unorm` everywhere else. — [Chromium gpu.cc](https://github.com/chromium/chromium/blob/main/third_party/blink/renderer/modules/webgpu/gpu.cc)
- Canvas `usage` defaults to 0x10 (RENDER_ATTACHMENT). "RENDER_ATTACHMENT is the default, but is not automatically included if the usage is explicitly set." — [WebGPU spec GPUCanvasConfiguration](https://gpuweb.github.io/gpuweb/#canvas-configuration)
- `getCurrentTexture()` lifetime — [WebGPU spec §21 GPUCanvasContext](https://gpuweb.github.io/gpuweb/#dom-gpucanvascontext-getcurrenttexture):
  - Apps "should call getCurrentTexture() in the same task that renders to the canvas texture. Otherwise, the texture could get destroyed".
  - At presentation "the texture is also destroyed".
  - "Expire the current texture" is called by configure(), canvas resize, presentation, transferToImageBitmap() and others.
- WebGL2: SRGB8_ALPHA8 is colour-renderable and filterable. SRGB8 (three-channel) is not renderable. — [webgl2fundamentals: data textures](https://webgl2fundamentals.org/webgl/lessons/webgl-data-textures.html)
- Related canvas features — [WebGPU news index](https://developer.chrome.com/docs/web-platform/webgpu/news):
  - HDR canvas tone mapping mode: Chrome 129.
  - srgb-linear and display-p3-linear colour spaces: Chrome 155–156.
  - An invalid canvas format throws a JS error: Chrome 132.

### Inferences
- **The swap-chain texture cannot be a material input.** It is destroyed at least once per frame, has only RENDER_ATTACHMENT by default, and is BGRA on Windows. Render targets must be engine-owned `GPUTexture`s, and the canvas only receives a final blit or tonemap pass.
- **LDR captures that materials sample:**
  - Use `rgba8unorm-srgb` to get hardware sRGB decode on sample and linear blending on write.
  - If compute (storage) access is also needed, create `rgba8unorm` with `viewFormats:['rgba8unorm-srgb']`, accepting the possible cost the spec warns about. The -srgb formats have no STORAGE_BINDING.
  - Prefer RGBA over BGRA for captures. BGRA only matters for the canvas, and RGBA keeps readback byte order uniform.
- **HDR captures in rgba16float are linear**, so sRGB does not apply. The tonemap and encode happens in the material or UI pass that displays them.
- **The WebGL2 default framebuffer has no sRGB option** that I sourced. Render to SRGB8_ALPHA8 FBOs and blit, or encode in the shader.

### Gaps
- I found no measurement of how much `viewFormats` srgb aliasing costs on D3D12 in Dawn. The spec only warns that it can.

## 3. Usage flags and validation: required flags, why a pass cannot sample its own attachment, the read-only depth exception, WebGL2 feedback loops, and how engines avoid self-sampling

### Takeaway
A sampled render target needs `RENDER_ATTACHMENT | TEXTURE_BINDING`, plus `COPY_SRC` for readback or previous-frame copies and `COPY_DST` if it is ever a copy destination. WebGPU validates per subresource (mip level and array layer) per usage scope:
- A writable attachment cannot share a render pass with a TEXTURE_BINDING of the same subresource. Dawn reports "...includes writable usage and another usage in the same synchronization scope."
- A depth/stencil attachment marked read-only can be sampled in the same pass.

WebGL turns GL's undefined feedback loops into INVALID_OPERATION at draw time. Engines therefore schedule captures before their consumers and use ping-pong or previous-frame textures for recursive views.

### Cited Findings
- Texture usage flags: COPY_SRC, COPY_DST, TEXTURE_BINDING, STORAGE_BINDING, RENDER_ATTACHMENT and TRANSIENT_ATTACHMENT (0x20, "intended to be temporary (a hint for optimization), as it is only used within a render pass"). — [WebGPU spec §6.1](https://gpuweb.github.io/gpuweb/#dom-gputextureusage-transient_attachment)
- createTexture validation — [WebGPU spec createTexture](https://gpuweb.github.io/gpuweb/#dom-gpudevice-createtexture):
  - Usage must not be 0.
  - With RENDER_ATTACHMENT, the format must be renderable and the dimension "2d" or "3d".
  - With TRANSIENT_ATTACHMENT, the usage must equal exactly `TRANSIENT_ATTACHMENT | RENDER_ATTACHMENT`, with no viewFormats, "2d", mipLevelCount 1 and one layer.
- Internal usages — [WebGPU spec §3.4.3](https://gpuweb.github.io/gpuweb/#programming-model-resource-usages):
  - *constant* comes from TEXTURE_BINDING.
  - *attachment* is a "read/write output attachment or write-only resolve target".
  - *attachment-read* is a "read-only attachment".
- A usage list is compatible only if one of these holds — [WebGPU spec §3.4.3](https://gpuweb.github.io/gpuweb/#programming-model-resource-usages):
  - every usage is input, constant, storage-read or attachment-read;
  - every usage is storage (the "usage scope storage exception");
  - every usage is attachment (the "usage scope attachment exception", which exists for disjoint 3D slices).
- Read-only depth example: "a single depth/stencil texture can be used as two different read-only usages in a render pass simultaneously": attachment-read with depthReadOnly/stencilReadOnly, plus constant as a texture binding. — [WebGPU spec §3.4.3](https://gpuweb.github.io/gpuweb/#programming-model-resource-usages)
- "A usage scope is a map from subresource to list<internal usage>". Each usage list must be compatible. A subresource is a whole buffer or a texture subresource (mip level × array layer × aspect). — [WebGPU spec §3.4.4](https://gpuweb.github.io/gpuweb/#programming-model-synchronization)
- Dawn validation error text (CommandValidation.cpp): `"%s usage (%s) includes writable usage and another usage in the same synchronization scope."` Dawn's unit tests assert this substring. — [Dawn CommandValidation.cpp](https://dawn.googlesource.com/dawn/+/refs/heads/main/src/dawn/native/CommandValidation.cpp)
- Chrome 123: "Separate read-only state for stencil and depth aspects". — [WebGPU news index](https://developer.chrome.com/docs/web-platform/webgpu/news)
- A Dawn D3D12 fix added a missing render-pass flag for read-only depth-stencil attachments, which had caused a debug-layer error. — [Dawn commit 66bf64e](https://dawn.googlesource.com/dawn/+/66bf64e67071911fffd159a4e3d556d055e76d85)
- queue.submit validation requires every used GPUTexture to have `[[destroyed]]` false and every external texture to be unexpired. — [WebGPU spec queue.submit](https://gpuweb.github.io/gpuweb/#dom-gpuqueue-submit)
- WebGL: GL ES leaves feedback loops undefined. "In the WebGL API, such operations that would cause such feedback loops ... will instead generate an INVALID_OPERATION error." WebGL 2.0 inherits the WebGL 1.0 differences. — [WebGL 1.0 spec, "Feedback Loops Between Textures and the Framebuffer"](https://registry.khronos.org/webgl/specs/latest/1.0/)
- Firefox's copy feedback-loop detection flags the same texture attached at the **same mip level**. The texture targets need not match, citing GLES 3.0.4 p211. — [Mozilla review 63892](https://reviewboard.mozilla.org/r/63892/diff/)
- A 2013 Khronos list post says that in ANGLE's D3D11 backend, fragments affected by a sampled-and-rendered texture "simply render black". This is why WebGL made it an error. — [public_webgl 2013](https://www.khronos.org/webgl/public-mailing-list/public_webgl/1310/msg00038.php)
- An Emscripten report shows Chrome's message for this case: "Source and destination textures of the draw are the same". — [emscripten-discuss thread](https://groups.google.com/g/emscripten-discuss/c/ryyUgPIae6M)

### Inferences
- **Flag set for a render target:**
  - Base: `RENDER_ATTACHMENT | TEXTURE_BINDING | COPY_SRC`.
  - Add COPY_DST only when the target receives previous-frame copies or uploads.
  - Add STORAGE_BINDING only for compute mip or post passes, and only on storage-capable formats (rgba16float yes, -srgb no).
  - MSAA colour and depth that are only resolved can be `TRANSIENT_ATTACHMENT | RENDER_ATTACHMENT` (see §5).
- **Rendering mip N while sampling mip N-1 of the same texture in one pass is legal**, because they are different subresources. Mip generators rely on this.
- **No self-sampling guarantee, WebGPU and WebGL2 alike:**
  - (a) Order: encode every capture pass before any pass that samples it.
  - (b) A camera whose view contains a surface showing its own target must get a different texture. Either ping-pong two textures (swap each frame: zero copy, 2× memory) or `copyTextureToTexture` into a "previous" texture (one full-bandwidth copy, 1× extra memory).
  - (c) While a capture pass runs, give its own materials a fallback/previous bind group. In WebGPU the whole render pass is one usage scope, so a bind group referencing the attachment invalidates the pass even if the offending draw is culled. This is my reading of the usage-scope model; see Gaps.
- **Depth reuse:** a capture's depth can be sampled in a later pass, or in the same pass as a read-only depth attachment (for soft particles or decals), without a copy.

### Gaps
- I did not extract the spec algorithm text showing whether `setBindGroup` alone (with no draw) adds a bind group's resources to a render pass usage scope. The engine should assume it does and test with Dawn.
- I found no current ANGLE documentation of the exact mip-range rule (base/max level) for WebGL2 feedback detection. The Mozilla patch and old reports show it is per attached mip level.

## 4. Mipmaps: WebGPU's lack of generateMipmap, the standard generators, WebGL2 generateMipmap rules, anisotropy on render targets

### Takeaway
WebGPU has no `generateMipmap`. Engines run one render pass per mip level per array layer, sampling level N-1 with a linear sampler. three.js caches these passes as render bundles, and webgpufundamentals uses a per-format pipeline cache. A compute downsampler is possible only for storage-capable formats. WebGL2 `generateMipmap` works only on formats that are both colour-renderable and texture-filterable, so RGBA16F needs a colour-buffer-float extension and RGBA32F needs that plus `OES_texture_float_linear`. Anisotropic filtering works on any sampled texture with a mip chain, but every filter must be linear.

### Cited Findings
- webgpufundamentals generates mips "by rendering". The method — [webgpufundamentals: importing textures](https://webgpufundamentals.org/webgpu/lessons/webgpu-importing-textures.html):
  - Level count is `1 + Math.log2(maxSize) | 0`.
  - Each level is a pass with a textured quad reading `baseMipLevel-1` through a `minFilter:'linear'` sampler and rendering into a view with `mipLevelCount: 1`.
  - Pipelines are cached per format.
  - It needs TEXTURE_BINDING, RENDER_ATTACHMENT and COPY_DST (for uploads).
- A renderable texture view must have mipLevelCount 1 and arrayLayerCount 1, with dimension "2d", "2d-array" or "3d". So one level or layer per attachment. — [WebGPU spec, renderable texture view](https://gpuweb.github.io/gpuweb/#renderable-texture-view)
- three.js `WebGPUTexturePassUtils.generateMipmaps` — [three.js WebGPUTexturePassUtils.js](https://github.com/mrdoob/three.js/blob/dev/src/renderers/webgpu/utils/WebGPUTexturePassUtils.js):
  - It loops `for baseMipLevel = 1..mipLevelCount-1`, then `for baseArrayLayer`, and begins a render pass per (level, layer).
  - Passes are recorded as render bundles cached on the texture (`_mipmapCreateBundles` / `_mipmapRunBundles`).
  - A cube-aware shader path samples faces through `faceMat`.
- WebGL2: "for sized internal formats, generateMipmap only works if you would be able to render into the texture if you attached it to a framebuffer and the format supports texture filtering". Compressed and depth formats are unsupported. — [MDN WebGL best practices](https://developer.mozilla.org/en-US/docs/Web/API/WebGL_API/WebGL_best_practices)
- Mipmaps cost about 33% extra memory for square textures. — [MDN WebGL best practices](https://developer.mozilla.org/en-US/docs/Web/API/WebGL_API/WebGL_best_practices)
- WebGPU sampler anisotropy — [WebGPU spec GPUSamplerDescriptor](https://gpuweb.github.io/gpuweb/#dom-gpusamplerdescriptor-maxanisotropy):
  - `maxAnisotropy` defaults to 1. "Most implementations support maxAnisotropy values in range between 1 and 16". The value is clamped to the platform maximum.
  - If maxAnisotropy > 1, then magFilter, minFilter and mipmapFilter "must be "linear"".
- Storage support (§1): rgba16float, rgba8unorm and r32float have write-only storage in core, so a compute downsampler can write them. -srgb formats have none. — [WebGPU spec §26.1.1](https://gpuweb.github.io/gpuweb/#plain-color-formats)

### Inferences
- **Cost per capture with mips:** (levels − 1) tiny render passes, for example 10 for a 1024² target. GPU cost is small (about 1/3 of one full-res fill in total). CPU encoding cost is the main overhead, which is why three.js pre-records render bundles. Generate mips only for targets sampled at varying scale (minified monitors, reflections); screens seen face-on can skip them.
- **Compute path:** a single-dispatch downsampler (SPD-style) on rgba16float can write all levels in one pass on core WebGPU. An rgba8unorm-srgb target needs an rgba8unorm alias via viewFormats, or the render-pass path.
- **WebGL2 rule:** call `generateMipmap` only after confirming the format is renderable via the extension, or fall back to no mips (LINEAR without MIPMAP filter).

### Gaps
- I found no benchmark comparing render-pass and compute mip generation in Dawn on D3D12.

## 5. MSAA: sampleCount 1 or 4, no direct sampling, resolveTarget, WebGL2 renderbuffer + blit, cost

### Takeaway
WebGPU textures allow sampleCount 1 or 4 only. Multisampled textures must be single-mip, single-layer 2D. They can be bound only as `texture_multisampled_2d` with a non-"float" (non-filterable) sample type, so they cannot be filtered. Normal use is a 4× attachment resolved into a 1× `resolveTarget` of the same format in the same pass. `TRANSIENT_ATTACHMENT` (Chrome 146) lets the 4× buffer be discarded at pass end. WebGL2 has no multisampled textures: use `renderbufferStorageMultisample` plus `blitFramebuffer`. Float MSAA there is optional even with `EXT_color_buffer_float`.

### Cited Findings
- WebGPU multisample rules — [WebGPU spec createTexture](https://gpuweb.github.io/gpuweb/#dom-gpudevice-createtexture):
  - "descriptor.sampleCount must be either 1 or 4."
  - "If descriptor.sampleCount > 1: descriptor.mipLevelCount must be 1. descriptor.size.depthOrArrayLayers must be 1."
  - 3D textures require sampleCount 1.
- resolveTarget validation — [WebGPU spec GPURenderPassColorAttachment](https://gpuweb.github.io/gpuweb/#dom-gpurenderpasscolorattachment-resolvetarget):
  - render texture sampleCount > 1 and resolve texture sampleCount 1;
  - the resolve view is "a non-3d renderable texture view" with the same render extent;
  - view and texture formats are equal;
  - the format supports resolve;
  - the resolve view's usage must not include TRANSIENT_ATTACHMENT.
- A binding with `multisampled: true` must have viewDimension "2d" and a sampleType that is not "float", so it is not filterable. — [WebGPU spec GPUTextureBindingLayout](https://gpuweb.github.io/gpuweb/#dom-gputexturebindinglayout-multisampled)
- Format support (§1): rgba16float, rgba8unorm(-srgb), bgra8unorm, rgb10a2unorm and r16float/rg16float resolve in core. rgba32float has no multisampling. r32float multisamples but cannot resolve. — [WebGPU spec §26.1.1](https://gpuweb.github.io/gpuweb/#plain-color-formats)
- Transient attachment validation — [WebGPU spec TRANSIENT_ATTACHMENT validation](https://gpuweb.github.io/gpuweb/#dom-gputextureusage-transient_attachment):
  - a color attachment whose view is transient must use `loadOp` "clear" and `storeOp` "discard";
  - transient textures must be "2d", single mip, single layer, with usage exactly TRANSIENT|RENDER_ATTACHMENT.
- Chrome 146 shipped `TRANSIENT_ATTACHMENT` — [What's New in WebGPU 146](https://developer.chrome.com/blog/new-in-webgpu-146):
  - It "lets render pass operations stay in tile memory, which avoids VRAM traffic".
  - "the driver may not need to allocate VRAM for it at all".
  - Feature-detect with `'TRANSIENT_ATTACHMENT' in GPUTextureUsage`.
  - Chrome 149–150 added stricter validation.
- The gpuweb issues "Multisampled array textures: interaction with multiview and layered rendering" (#6284) and "...resolve target validation with multiview" (#6287) were closed in June 2026, as part of the view-instancing work. — [gpuweb #6284](https://github.com/gpuweb/gpuweb/issues/6284); [gpuweb #6287](https://github.com/gpuweb/gpuweb/issues/6287)
- WebGL2 multisampling — [WebGL 2.0 spec](https://registry.khronos.org/webgl/specs/latest/2.0/):
  - The IDL has `renderbufferStorageMultisample` and `blitFramebuffer`, and has no `texStorage2DMultisample` or TEXTURE_2D_MULTISAMPLE (a text search of the spec finds neither).
  - blitFramebuffer converts samples "to a single sample" when the read framebuffer is multisampled and the draw framebuffer is not.
  - renderbufferStorageMultisample "Generates INVALID_OPERATION when internalFormat == DEPTH_STENCIL && samples > 0".
- EXT_color_buffer_float: "Multi-sample floating-point color renderbuffers may optionally be supported." — [Khronos EXT_color_buffer_float](https://registry.khronos.org/webgl/extensions/EXT_color_buffer_float/)
- "DEPTH/STENCIL and/or multisampled attachments in particular are great candidates for invalidateFramebuffer." — [MDN WebGL best practices](https://developer.mozilla.org/en-US/docs/Web/API/WebGL_API/WebGL_best_practices)

### Inferences
- **Memory per 1080p rgba16float capture with 4× MSAA:**
  - 4× colour ≈ 63 MiB
  - 1× resolve ≈ 15.8 MiB
  - 4× depth24plus ≈ 31.6 MiB
  - Total about 110 MiB, versus about 24 MiB without MSAA.
- **Recommendations:**
  - Default captures to sampleCount 1, with MSAA as a per-target opt-in.
  - When on, make the 4× colour and depth transient with storeOp "discard", so the only persistent memory is the resolve target.
- **WebGL2 MSAA float:**
  - Query `getInternalformatParameter(RENDERBUFFER, RGBA16F, SAMPLES)` and fall back to no MSAA or RGBA8 when it is empty.
  - `MAX_SAMPLES` bounds the sample count.
- **Sampling a multisampled capture** from a material in WebGPU means `textureLoad` per sample (a custom resolve) and no mips, so materials should always sample the resolve target.

### Gaps
- Whether Dawn on D3D12 (desktop, immediate-mode GPUs) saves any VRAM with TRANSIENT_ATTACHMENT is undocumented in the sources found. The Chrome post frames the benefit around tile memory.

## 6. Cube render targets: one pass per face vs layered rendering, cube and 2D-array views, multiview/view-instancing status

### Takeaway
Core WebGPU cannot do layered rendering. A render attachment view covers exactly one array layer, and there is no geometry shader or render-target-array-index output. So a cube capture is six render passes (or six attachments in passes that each draw one face's geometry), each into a "2d" or single-layer "2d-array" view of one face, after which the texture is sampled through a "cube" view. View instancing (multiview) exists only as a merged proposal plus open issues. It is not in Chrome through 156, so Electron 45 lacks it. three.js's CubeCamera does six full renders.

### Cited Findings
- A renderable texture view needs dimension "2d", "2d-array" or "3d", mipLevelCount 1 and arrayLayerCount 1. — [WebGPU spec, renderable texture view](https://gpuweb.github.io/gpuweb/#renderable-texture-view)
- A cube view "has 6 array layers, each corresponding to a face of the cube" in a fixed order. — [WebGPU spec GPUTextureViewDimension](https://gpuweb.github.io/gpuweb/#dom-gputextureviewdimension-cube)
- In compatibility mode only: a "cube" textureBindingViewDimension requires exactly 6 layers and "cube-array" is disallowed. Core devices have neither restriction. — [WebGPU spec createTexture](https://gpuweb.github.io/gpuweb/#dom-gpudevice-createtexture)
- `maxTextureArrayLayers` defaults to 256, and Chrome 126 raised the maximum adapters expose. — [WebGPU spec §3.6.2](https://gpuweb.github.io/gpuweb/#limits); [WebGPU news index](https://developer.chrome.com/docs/web-platform/webgpu/news)
- Render to a slice of a 3D texture: Chrome 125. — [WebGPU news index](https://developer.chrome.com/docs/web-platform/webgpu/news)
- gpuweb #4109 "View instancing" is OPEN with milestone "Milestone 4+". It was opened because a renderable view cannot be 2d-array with arrayLayerCount 2 for XR. — [gpuweb #4109](https://github.com/gpuweb/gpuweb/issues/4109)
- A maintainer listed what progress needs: a proposal doc, a prototype and CTS coverage. A contributor then wrote the proposal and said "Quest browser will also ship with this feature behind experimental flags". — [gpuweb #4109](https://github.com/gpuweb/gpuweb/issues/4109)
- The proposal PR "add viewInstancing proposal" was merged 2026-06-04. — [gpuweb PR #6253](https://github.com/gpuweb/gpuweb/pull/6253)
- Follow-up view-instancing issues (#6279, #6280, #6289) are still open, updated June–September 2026. #5575 "Support for multiview" was closed as a duplicate. — [gpuweb #6280](https://github.com/gpuweb/gpuweb/issues/6280); [gpuweb #5575](https://github.com/gpuweb/gpuweb/issues/5575)
- gpuweb #4812 "Dynamically choosing a render target array index slice from the vertex shader" (layered rendering) is open, last updated August 2026. — [gpuweb #4812](https://github.com/gpuweb/gpuweb/issues/4812)
- No multiview or view-instancing entry appears in Chrome's What's New list through Chrome 155–156. — [WebGPU news index](https://developer.chrome.com/docs/web-platform/webgpu/news)
- three.js CubeCamera calls `renderer.setRenderTarget(renderTarget, face, activeMipmapLevel); renderer.render(scene, cameraXX)` six times, and generates mipmaps "during the last call of render()". — [three.js CubeCamera.js](https://github.com/mrdoob/three.js/blob/dev/src/cameras/CubeCamera.js)
- WebGL2 attaches cube faces with `framebufferTexture2D` (TEXTURE_CUBE_MAP_POSITIVE_X + i) and array layers with `framebufferTextureLayer`. — [MDN framebufferTextureLayer](https://developer.mozilla.org/en-US/docs/Web/API/WebGL2RenderingContext/framebufferTextureLayer)

### Inferences
- **A cube capture costs about six scene renders** (six cull + draw passes), plus mips. Engine mitigations:
  - time-slice (one or two faces per frame);
  - lower resolution;
  - cull per face;
  - reuse a shared depth buffer, sized like one face, across the six passes.
- **Multiple faces cannot share one pass:** six colour attachments of rgba16float would exceed the 32-byte `maxColorAttachmentBytesPerSample` default (6 × 8 = 48), and every attachment receives the same rasterised geometry anyway.
- **Cube MSAA** has to be a 4× single-layer 2D attachment per face, resolved into the face's 2D view. Multisampled array or cube textures are not allowed.

### Gaps
- The text of the merged viewInstancing proposal (feature name, validation) was not read, and no Chrome intent-to-prototype was found.

## 7. Resizing and lifetime: immutability, destroy(), destroyed textures in bind groups, memory accounting, limits, Chromium/Dawn memory budget

### Takeaway
A WebGPU texture's size, format, usage, mip count and sample count are fixed at `createTexture`, so resizing means creating a new texture and every view and bind group that references it. `destroy()` marks the texture destroyed, and any later `submit` that uses it fails validation. There is no API that reports how much VRAM a texture uses, so the engine must keep its own count. Allocation failure surfaces as an out-of-memory error. The default 2D texture size limit is 8192 (4096 in compatibility mode), and adapters may allow more only if requested at device creation. On D3D12, Dawn manages residency against the OS budget from DXGI.

### Cited Findings
- `GPUTexture.destroy()` sets `[[destroyed]]` to true on the device timeline. It is the explicit release (the buffer version notes implementations "can free resource allocations"). — [WebGPU spec destroy()](https://gpuweb.github.io/gpuweb/#dom-gputexture-destroy)
- queue.submit requires every referenced GPUTexture to have `[[destroyed]]` false. — [WebGPU spec queue.submit](https://gpuweb.github.io/gpuweb/#dom-gpuqueue-submit)
- An object is valid to use with a target only if `object.[[device]]` equals `targetObject.[[device]]` and both are valid. — [WebGPU spec §3.2.1](https://gpuweb.github.io/gpuweb/#abstract-opdef-valid-to-use-with)
- createTexture can "generate an out-of-memory error, invalidate t, and return". — [WebGPU spec createTexture](https://gpuweb.github.io/gpuweb/#dom-gpudevice-createtexture)
- "A WebGPU implementation may limit the available GPU memory to an application, in order to keep other applications responsive". The same section mentions watchdog timers for GPU hangs. — [WebGPU spec §2.1.9](https://gpuweb.github.io/gpuweb/#security-dos)
- Default limits: `maxTextureDimension2D` 8192 (compatibility 4096), `maxTextureDimension3D` 2048, `maxTextureArrayLayers` 256, `maxBufferSize` 256 MiB. — [WebGPU spec §3.6.2](https://gpuweb.github.io/gpuweb/#limits)
- Chrome notes that adapter limits can exceed the defaults but must be requested explicitly in `requestDevice()`. Newer error messages hint at this. — [What's New in WebGPU 133](https://developer.chrome.com/blog/new-in-webgpu-133); [What's New in WebGPU 126](https://developer.chrome.com/blog/new-in-webgpu-126)
- Dawn's D3D12 ResidencyManager — [Dawn ResidencyManagerD3D12.cpp](https://dawn.googlesource.com/dawn/+/refs/heads/main/src/dawn/native/d3d12/ResidencyManagerD3D12.cpp):
  - It reads `QueryVideoMemoryInfo`, the budget "defined by the operating system".
  - It caps external reservation at half the budget and caps Dawn's own budget at `kBudgetCap = 0.95` of it.
  - It evicts heaps in LRU order to stay within budget.
- "Memory heaps info" landed as an adapter-info feature in Chrome 121. — [WebGPU news index](https://developer.chrome.com/docs/web-platform/webgpu/news)
- `getCurrentTexture()` textures are destroyed at presentation and on canvas resize. — [WebGPU spec §21](https://gpuweb.github.io/gpuweb/#dom-gpucanvascontext-getcurrenttexture)

### Inferences
- **Resize protocol:**
  1. Create the new texture.
  2. Rebuild its views and bump a "generation" on the render target.
  3. Have materials lazily rebuild bind groups whose generation is stale.
  4. Destroy the old texture only after the frame that last used it is submitted.
  - WebGPU implementations keep resources alive for already-submitted work (Dawn defers), but submitting a *new* command buffer that references the old texture after destroy() is a validation error.
- **Debounce resizes** (for example, size buckets or "resize on settle") so a window drag does not churn allocations.
- **Accounting:** w × h × bytesPerTexel × layers × (4/3 if mipped) × sampleCount, plus depth. Report it per target in the editor, because the browser exposes no texture-memory query.
- **Out-of-memory:** wrap target creation in `pushErrorScope('out-of-memory')` so script-created targets fail gracefully instead of invalidating silently.

### Gaps
- No primary source states Chromium's per-process GPU memory cap for WebGPU, or any Electron-specific override. Dawn's residency code shows OS-budget-based eviction, not a hard web limit.
- `memoryHeaps` content and availability (developer flag or not) was not verified.

## 8. Bind group churn and per-stage texture limits when materials sample render targets

### Takeaway
A bind group fixes *which* texture views it references; their *contents* can change freely. A material that samples a render target therefore keeps the same bind group frame to frame. It needs a new one only when the target is recreated (resize or format change) or when it alternates ping-pong textures, in which case cache one bind group per buffer. The default budget is 16 sampled textures per stage and 4 bind groups. An external (video) texture binding counts as four sampled textures plus a sampler plus a uniform buffer.

### Cited Findings
- Toji on bind groups — [Toji: WebGPU bind group best practices](https://toji.dev/webgpu-best-practices/bind-groups.html):
  - Bound resources can't change after creation, but their contents can, "and those changes will be reflected in the shader".
  - Group resources by update frequency (per-frame, per-material, per-draw), with lower indices changing least.
  - "Explicit pipeline layouts allow for bind groups to be re-used between pipelines".
- Defaults: `maxSampledTexturesPerShaderStage` 16, `maxStorageTexturesPerShaderStage` 4, `maxBindGroups` 4. — [WebGPU spec §3.6.2](https://gpuweb.github.io/gpuweb/#limits)
- Chrome 146 post, under Dawn (native) updates: "New tiers raise maxStorageBuffersPerShaderStage to 16 and maxSampledTexturesPerShaderStage to 48". — [What's New in WebGPU 146](https://developer.chrome.com/blog/new-in-webgpu-146)
- An external texture binding "conservatively uses" three sampled-texture bindings (planes), one sampled-texture binding (3D LUT), one sampler and one uniform buffer. — [WebGPU spec §6.4 GPUExternalTexture](https://gpuweb.github.io/gpuweb/#gpuexternaltexture)
- Related Chrome changes — [WebGPU news index](https://developer.chrome.com/docs/web-platform/webgpu/news):
  - Chrome 140: shorthand for using a texture where a texture view is used, so bind group entries can take the GPUTexture.
  - Chrome 138: buffer-as-binding shorthand.
  - Chrome 146: WGSL `texture_and_sampler_let`, which "prepares for bindless support".
- Chrome 132: "Texture view usage", meaning a view can declare a subset of the texture's usages. — [WebGPU news index](https://developer.chrome.com/docs/web-platform/webgpu/news)

### Inferences
- **Render target slots in the binding layout:** treat a render target as an ordinary texture slot in the material's group. Changing which target a material samples is a bind group swap (a cached object), not a pipeline change.
- **Recreate-on-resize** is the only forced rebuild. Key the cache on (material, target generation).
- **Budget per material:** typical PBR sets use 5–8 sampled textures, so 2–4 render target slots per material fit in 16. External-texture slots cost 4 each.
- **Above 16:** request a higher `maxSampledTexturesPerShaderStage` from `adapter.limits` at device creation, rather than relying on Dawn-native tiers whose web exposure is unverified.

### Gaps
- No measured cost of `createBindGroup` in Chrome/Dawn was found. Toji's article does not quantify it.
- Whether Chrome's web-exposed limits on D3D12 adapters actually exceed 16 sampled textures was not verified. Read `adapter.limits`.

## 9. Command submission and ordering: N extra views per frame, previous-frame copies, per-pass timestamps

### Takeaway
All captures can be encoded as separate render passes in the same command encoder as the main view, before it, in one `queue.submit`. Passes run in encoding order and usage scopes are per pass, so a later pass may sample what an earlier pass rendered. Previous-frame copies are `copyTextureToTexture` with COPY_SRC/COPY_DST, equal sample counts and copy-compatible formats. Per-capture GPU cost can be measured with `timestampWrites` on each pass descriptor (Chrome 121+), but Chrome quantises timestamps to 100 µs unless the "WebGPU Developer Features" flag is on.

### Cited Findings
- timestamp-query adds `timestampWrites` to GPURenderPassDescriptor and GPUComputePassDescriptor. Values resolve via `resolveQuerySet()` as nanoseconds. "Timestamp values are implementation-defined", and apps must tolerate arbitrary results. — [WebGPU spec §20.4](https://gpuweb.github.io/gpuweb/#timestamp)
- Timestamp precision is lowered for security, and COOP/COEP isolation does not make queue-timeline timers safe. — [WebGPU spec §2.1.7](https://gpuweb.github.io/gpuweb/#security-timing)
- Chrome quantises timestamps, "reducing the resolution to 100 microseconds". Users can disable this with chrome://flags/#enable-webgpu-developer-features, and Dawn has a `timestamp_quantization` toggle. — [What's New in WebGPU 120](https://developer.chrome.com/blog/new-in-webgpu-120)
- "Timestamp queries in compute and render passes": Chrome 121. "Unique submitted command buffers" (a command buffer can be submitted only once): Chrome 126. — [WebGPU news index](https://developer.chrome.com/docs/web-platform/webgpu/news)
- copyTextureToTexture requires COPY_SRC on the source, COPY_DST on the destination, equal sampleCount and copy-compatible formats (equal, or differing only by -srgb). Depth copies must cover all aspects. — [WebGPU spec copyTextureToTexture](https://gpuweb.github.io/gpuweb/#dom-gpucommandencoder-copytexturetotexture)
- Chrome 127 "better command encoder errors". — [WebGPU news index](https://developer.chrome.com/docs/web-platform/webgpu/news)

### Inferences
- **Frame layout:**
  1. capture passes (and their mips) in dependency order
  2. main scene
  3. UI
  4. one submit
- **Electron timing:** the 100 µs quantisation still applies by default in Electron, because it is Chromium. Editor-only profiling can enable the developer-features switch (as a Chromium command-line flag) for full resolution, and shipped games should average over many frames.
- **Recursive "previous frame" views:** ping-pong is free. `copyTextureToTexture` costs one read and one write of the whole texture (about 31.6 MiB of traffic for 1080p rgba16float).

### Gaps
- I did not extract the exact spec sentence guaranteeing in-order execution of passes and submits. The engine relies on it; it is standard WebGPU behaviour but uncited here.
- No source quantified D3D12 overhead per extra render pass in Dawn.

## 10. CPU readback: WebGPU mapAsync and its 256-byte row alignment, WebGL2 readPixels vs PBO + fence, and the script API consequences

### Takeaway
WebGPU readback is always asynchronous:
1. `copyTextureToBuffer` into a `MAP_READ | COPY_DST` buffer, with `bytesPerRow` a multiple of 256;
2. submit;
3. `await buffer.mapAsync(READ)`.
The result arrives at least a frame later. `depth24plus` cannot be copied out. WebGL2 `readPixels` into client memory blocks: a full pipeline finish plus a cross-process round-trip in Chrome. The non-blocking path is readPixels into a PIXEL_PACK_BUFFER, `fenceSync`, poll `clientWaitSync(…, 0)` across tasks, then `getBufferSubData`. Script APIs like "read pixel" or "save screenshot" must therefore return Promises.

### Cited Findings
- WebGPU readback rules — [WebGPU spec](https://gpuweb.github.io/gpuweb/#dom-gpubuffer-mapasync):
  - "imageCopyBuffer.bytesPerRow must be a multiple of 256" for texture↔buffer copies.
  - MAP_READ "May only be combined with COPY_DST."
  - `mapAsync` "resolves the returned Promise when the GPUBuffer's content is ready to be accessed with getMappedRange()".
- depth24plus is not a valid texel copy source. — [WebGPU spec §26.1.2](https://gpuweb.github.io/gpuweb/#depth-formats)
- Chrome 145 added "experimental synchronous buffer mapping in workers". — [What's New in WebGPU 146 (index section)](https://developer.chrome.com/blog/new-in-webgpu-146)
- WebGL2 readPixels into client memory "is a blocking operation, as WebGL must completely finish all previous rendering operations ... In multi-process WebGL implementations, it also incurs an expensive inter-process round-trip". The spec recommends readPixels into a PIXEL_PACK_BUFFER plus getBufferSubData. — [WebGL 2.0 spec](https://registry.khronos.org/webgl/specs/latest/2.0/)
- `getBufferSubData` is blocking. Avoid the block by inserting a `fenceSync` after writing and waiting for it before reading, and use `_READ` usage hints. — [WebGL 2.0 spec](https://registry.khronos.org/webgl/specs/latest/2.0/)
- `clientWaitSync` rules — [WebGL 2.0 spec](https://registry.khronos.org/webgl/specs/latest/2.0/):
  - Implementations "must impose a short maximum timeout", and "It is acceptable for an implementation to impose a zero maximum timeout".
  - Sync objects cannot signal "until control has returned to the user agent's main loop".
- MDN gives a full `readPixelsAsync` (PIXEL_PACK_BUFFER → fenceSync → flush → poll `clientWaitSync` with setTimeout → getBufferSubData) and advises "flush after inserting a fence before polling". — [MDN WebGL best practices](https://developer.mozilla.org/en-US/docs/Web/API/WebGL_API/WebGL_best_practices)
- On float framebuffers, RGBA/FLOAT is valid for readPixels and RGBA/UNSIGNED_BYTE is not. — [Khronos EXT_color_buffer_float](https://registry.khronos.org/webgl/extensions/EXT_color_buffer_float/)

### Inferences
- **Script API:**
  - `readPixel(x, y)` and `readRegion` must be `Promise`-returning, and resolve no earlier than the next task (WebGL2) or after GPU completion (WebGPU, typically one or more frames).
  - A batch API (queue several reads per frame, one copy, one map) avoids per-pixel round-trips.
  - Pad rows to 256 bytes and strip the padding on the CPU. A 1×1 rgba16float read still needs a 256-byte row.
- **Screenshot:**
  1. Resolve or tonemap into an rgba8unorm texture.
  2. copyTextureToBuffer, then mapAsync.
  3. Hand the bytes to a worker or OffscreenCanvas for PNG encoding.
  - Alternatively draw into a dedicated canvas and `toBlob()`.
- **Depth picking:** use depth32float or depth16unorm, or write depth to a colour target, because depth24plus cannot be copied out.

### Gaps
- I did not find Chrome-specific measurements of mapAsync latency in frames on D3D12.

## 11. Showing a render target in DOM/HTML UI or a second canvas; copyExternalImageToTexture; cross-device sharing

### Takeaway
One GPUDevice can configure many canvases, so the cheap way to show a render target in DOM UI is a second `<canvas>` configured with the same device, with a blit pass into its `getCurrentTexture()` each frame. A straight `copyTextureToTexture` works only if the formats are copy-compatible (rgba16float RT → rgba16float canvas), so BGRA/RGBA mismatches need a shader blit. GPU objects cannot cross devices. `copyExternalImageToTexture` (DOM → GPU) is a full copy each call and requires the destination to have RENDER_ATTACHMENT | COPY_DST. `transferToImageBitmap()` moves the canvas image without a copy.

### Cited Findings
- "valid to use with" requires `object.[[device]]` to equal `targetObject.[[device]]`. A texture from one device cannot be used on another. — [WebGPU spec §3.2.1](https://gpuweb.github.io/gpuweb/#abstract-opdef-valid-to-use-with)
- Canvas formats are bgra8unorm, rgba8unorm and rgba16float. A custom `usage` can add COPY_DST or TEXTURE_BINDING but must re-include RENDER_ATTACHMENT. — [WebGPU spec §21.4](https://gpuweb.github.io/gpuweb/#canvas-configuration)
- transferToImageBitmap() is "equivalent to "moving" (and possibly alpha-clearing) the image contents into the ImageBitmap, without a copy". — [WebGPU spec §21](https://gpuweb.github.io/gpuweb/#dom-gpucanvascontext-getcurrenttexture)
- copyExternalImageToTexture destination rules: "texture.usage must include both RENDER_ATTACHMENT and COPY_DST"; "2d"; sampleCount 1; a renderable plain colour format that is unorm/unorm-srgb or float/ufloat. — [WebGPU spec copyExternalImageToTexture](https://gpuweb.github.io/gpuweb/#dom-gpuqueue-copyexternalimagetotexture)
- copyExternalImageToTexture sources are ImageBitmap, HTMLCanvasElement and HTMLVideoElement. It makes a full copy each time; the article estimates about 31 MB per 4K rgba8unorm frame. — [webgpufundamentals: importing textures](https://webgpufundamentals.org/webgpu/lessons/webgpu-importing-textures.html)
- HTMLImageElement and ImageData sources arrived in Chrome 118. Orientation handling arrived in Chrome 133. — [WebGPU news index](https://developer.chrome.com/docs/web-platform/webgpu/news)
- Chrome 136 "Save and copy canvas images" adds context-menu save/copy of WebGPU canvases. — [WebGPU news index](https://developer.chrome.com/docs/web-platform/webgpu/news)
- Electron 45 release notes mention a fix for "A crash in the sharedTexture module when the GPU context becomes unavailable". Electron has a sharedTexture module for GPU texture sharing. — [Electron releases: v45.0.0](https://releases.electronjs.org/release/v45.0.0)

### Inferences
- **In-editor previews** (Studio panels, inspector thumbnails of a render target): a per-panel canvas on the *same* GPUDevice with a tonemap/blit pass is the right primitive, with no CPU round-trip.
- **Avoid** `ImageBitmap → <img>` or `toDataURL` paths per frame. Keep them for one-off thumbnails or screenshots.
- **Game-side HTML UI overlays** in a web build: the same approach, a canvas per widget. Each costs one extra blit pass and one more swap-chain present per frame, so cap the count.
- **Electron's `sharedTexture`/offscreen rendering** is a separate cross-process path for embedding Chromium output. It does not hand textures to the page's GPUDevice; see Gaps.

### Gaps
- No source quantifies the per-canvas compositing overhead of many WebGPU canvases in Chromium.
- Whether Electron's sharedTexture module can import into a page's WebGPU device was not researched.

## 12. Video and external textures in the same material slot

### Takeaway
`importExternalTexture()` gives a zero-copy-capable `GPUExternalTexture`, bound as `texture_external`. Imports from HTMLVideoElement expire automatically after the task, so you re-import and rebuild the bind group every frame. Since Chrome 137 an `externalTexture` binding also accepts a plain `GPUTextureView` (rgba8unorm, bgra8unorm or rgba16float), so one "screen" material shader can show either a video or a render target. Each external slot costs four sampled-texture bindings against the limit.

### Cited Findings
- External texture lifetime — [WebGPU spec §6.4.1](https://gpuweb.github.io/gpuweb/#external-texture-creation):
  - "An external texture created from an HTMLVideoElement expires (is destroyed) automatically in a task after it is imported".
  - A VideoFrame import expires "when, and only when, the source VideoFrame is closed".
- The implementation may avoid copying the source. The binding conservatively counts as 3 plane textures + 1 LUT texture + 1 sampler + 1 uniform buffer. — [WebGPU spec §6.4](https://gpuweb.github.io/gpuweb/#gpuexternaltexture)
- A GPUTexture/GPUTextureView bound to an external texture binding must have format "rgba8unorm, bgra8unorm, or rgba16float". — [WebGPU spec, bind group creation](https://gpuweb.github.io/gpuweb/#dom-gpudevice-createbindgroup)
- Chrome versions: 113 (VideoFrame source), 116 (smooth video when importExternalTexture is called), 121 (display-p3 for external textures), 133 (VideoFrame displaySize), 137 ("Use texture view for externalTexture binding"). — [WebGPU news index](https://developer.chrome.com/docs/web-platform/webgpu/news); [Intent to Ship: GPUTextureView for externalTexture binding](https://groups.google.com/a/chromium.org/g/blink-dev/c/_uF6EV6PXRo/m/J0543SHmAwAJ)

### Inferences
- **A "monitor" material** can declare one `texture_external` input and accept a render target view (rgba16float or rgba8unorm) or a video. The catch is that `texture_external` sampling has no mips (base level, clamp-to-edge). Distant monitors may alias, so a mipmapped render target may prefer a normal `texture_2d` slot.
- **Video bind groups must be rebuilt per frame** because the import expires. Keep that group separate from the material's stable group.

### Gaps
- WGSL sampling functions for texture_external (for example `textureSampleBaseClampToEdge`) were not re-verified in this pass.

## 13. Electron/Chromium specifics: Dawn D3D12 issues with many render targets, float formats or offscreen rendering (2025–2026)

### Takeaway
I found no 2025–2026 Dawn or Chromium bug specifically about many render targets or float render targets on D3D12. The D3D12 fixes found concern render-pass edge cases, which are relevant to MRT and read-only depth: a null RTV in slot 0 while slot 1 is used, the read-only depth-stencil render-pass flag, and placement alignment for render-target/depth textures. There is also an Intel driver workaround, and Electron 45's own GPU-process fixes. Treat these as reasons to keep colour attachments contiguous from slot 0 and to test read-only depth on Intel.

### Cited Findings
- Dawn D3D12 "Use same format for null RTV in render pass and unused RTV in PSO" (chromium:381742470) fixes a D3D12 debug-layer error "when we use a PSO that uses RTV at slot 1 and remain empty at slot 0". — [Dawn commit c190829](https://dawn.googlesource.com/dawn/+/c19082939045eeb1e5746ef1e416d8d399eff1e9)
- Dawn D3D12 "Add render pass flag for read-only depth stencil attachment" fixes a debug-layer error. — [Dawn commit 66bf64e](https://dawn.googlesource.com/dawn/+/66bf64e67071911fffd159a4e3d556d055e76d85)
- Dawn D3D12 "Fix debug layer error re: resource placement alignment": small placement alignment is not allowed for render target or depth-stencil textures. — [Dawn commit fde8810](https://dawn.googlesource.com/dawn/+/fde88108407eab21e7d7a1bf44712a87cc53b9d1)
- "Re-enable use_d3d12_render_pass on Intel ARL and ACM GPUs": D3D12 render passes had been disabled there because clearing depth-stencil textures inside a render pass failed until a driver fix. — [Dawn chromium/7850 log](https://dawn.googlesource.com/dawn/+/refs/heads/chromium/7850)
- A 2025 Skia-discuss thread: Graphite over Dawn rendering into a wrapped D3D12 texture updated only after an extra readback call. This is an interop scenario, not plain WebGPU. — [skia-discuss: Graphite render to wrapped texture](https://groups.google.com/g/skia-discuss/c/2XxM3L6yVJ4)
- Chrome D3D12 history — [WebGPU news index](https://developer.chrome.com/docs/web-platform/webgpu/news):
  - experimental Direct3D 11 backend (115);
  - DXC instead of FXC on Windows (121);
  - faster D3D12 shader compilation (136);
  - allow viewports to extend past render-target bounds (135).
- Electron 45 GPU notes — [Electron releases: v45.0.0](https://releases.electronjs.org/release/v45.0.0):
  - a fix for the GPU process being terminated in AppX/MSIX apps "when WebGPU fell back to SwiftShader";
  - a fix for GPU-process crash-looping when the sandbox can't read the install folder;
  - `app.getGPUInfo('complete')` no longer stalls;
  - `disableHardwareAcceleration()` fully disables GPU again on Windows;
  - Skia shader caching between launches;
  - a sharedTexture crash fix.
- Dawn caps its D3D12 residency budget at 95% of the OS budget and evicts by LRU. — [Dawn ResidencyManagerD3D12.cpp](https://dawn.googlesource.com/dawn/+/refs/heads/main/src/dawn/native/d3d12/ResidencyManagerD3D12.cpp)

### Inferences
- **Colour attachment slots:** always bind colour attachments contiguously from location 0. The null-RTV bug class shows sparse slot layouts are less tested on D3D12.
- **Read-only depth on Intel:** read-only depth with sampling (soft particles in capture passes) is supported but has had D3D12 render-pass bugs. Cover it in the engine's harness on Intel hardware.
- **Oversubscription:** many large render targets can push Dawn into residency eviction (thrash) rather than an outright OOM on D3D12. A per-project render-target memory budget in the engine is prudent.
- **Electron 45 has every WebGPU feature listed through Chrome 155–156:** float32-blendable, texture-formats-tier1/2 (adapter-dependent), transient attachments, texture view usage, texture-view-for-external-texture, timestamp queries in passes, and immediates (149–150). It does **not** have view instancing or layered rendering.

### Gaps
- No Chromium or Dawn issue-tracker search (issues.chromium.org) was possible within this pass. Bugs filed there in 2025–2026 about float render targets or many render targets on D3D12 may exist unseen.
- The exact Chromium 156 behaviour of `rg11b10ufloat-renderable` and tier1 availability on common Windows GPUs (NVIDIA, AMD, Intel) was not verified. Probe `adapter.features` in the shipped app.
