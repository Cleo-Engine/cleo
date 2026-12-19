# Web platform video for a WebGPU/WebGL2 engine: decode, GPU upload, codecs, alpha, streaming, capture, autoplay, CORS, colour and audio (Electron 45 / Chromium 156, Chrome, Edge, Firefox, Safari — as of 2026-12-18)

Scope note: this covers the platform only. How Unreal, Unity and Godot design video features is covered by another researcher. Browser versions are dated where a source gives a date. "[community]" marks forum, blog or third-party sources. "Inference" marks my own reasoning. Electron 45.0 is Chromium 156.0.8078.48 / V8 15.6 / Node 24.22.0 ([Electron blog: Electron 45.0](https://www.electronjs.org/blog/electron-45-0)). Can I use lists desktop Chrome up to 162 as of this writing ([caniuse importExternalTexture](https://caniuse.com/mdn-api_gpudevice_importexternaltexture)). So Electron 45's engine is about six milestones behind current Chrome stable (inference).

---

## 1. Decode paths: HTMLVideoElement vs. WebCodecs VideoDecoder (+ demuxer) vs. MSE / ManagedMediaSource

### Takeaway
`<video>` (fed by a plain URL, or by MSE for adaptive streaming) is the simplest path. It handles audio sync, playback rate and hardware decode. It is not frame-accurate: seeking is not frame-exact and `loop` has a long history of visible gaps. WebCodecs `VideoDecoder` gives frame-exact control and works in workers. It needs your own demuxer, your own A/V clock and audio path, and you must close every `VideoFrame` promptly. MSE runs in workers only in Chrome (108+). ManagedMediaSource is Safari-only.

### Cited Findings
**HTMLVideoElement / frame accuracy**
- The video element "doesn't guarantee frame-accurate seeking". web.dev points to WebCodecs for frame-accurate applications. `requestVideoFrameCallback` is described as "best effort" ([web.dev rVFC](https://web.dev/articles/requestvideoframecallback-rvfc)).
- Looping (mostly historical, 2010–2014):
  - A Mozilla bug noted that none of Chrome 17, Opera 11.52, Safari 5.1 or IE9 looped seamlessly ([Mozilla bug 449157](https://bugzilla.mozilla.org/show_bug.cgi?id=449157)).
  - Chromium's Dale Curtis (2014) said sample-accurate `loop` was "non-trivial" in Chrome and recommended an MSE-based approach, which he had used for seamless audio and video looping ([WHATWG list, Oct 2014](https://lists.w3.org/Archives/Public/public-whatwg-archive/2014Oct/0254.html)).
  - Firefox tracks seamless video looping in [bug 1262276](https://bugzil.la/1262276). Without it, reaching the end triggers a seek "which causes a visible skip".
  - [community] Users still report a pause on the first frame at the loop point ([Cloudinary community](https://support.cloudinary.com/hc/en-us/community/posts/360048210971-Video-Loop-Error-Not-Seamless)).
- Chrome 116 change: if `importExternalTexture()` is called with an HTMLVideoElement, Chrome no longer throttles that video's playback when it is not visible in the viewport ([Chrome: What's New in WebGPU 116](https://developer.chrome.com/blog/new-in-webgpu-116)). This matters for in-scene video whose `<video>` element is detached or offscreen.

**WebCodecs**
- Support:
  - Firefox shipped WebCodecs on desktop (Windows, macOS, Linux) in Firefox 130. Can I use shows AudioDecoder supported in Firefox 130+ ([caniuse AudioDecoder](https://caniuse.com/mdn-api_audiodecoder)).
  - Firefox for Android is still listed as not shipped ([Mozilla meta bug 1746557](https://bugzilla.mozilla.org/show_bug.cgi?id=1746557); [web-features explorer](https://web-platform-dx.github.io/web-features-explorer/features/webcodecs)).
  - Safari: partial support 16.4–18.7 and full support from 26.0 ([caniuse WebCodecs](https://caniuse.com/webcodecs)).
- WebCodecs only decodes; it does not demux.
  - [web-demuxer](https://github.com/ForeverSc/web-demuxer) is a WASM (FFmpeg-based) demuxer "designed for WebCodecs". Its full build handles mov, mp4, avi, flv, mkv and webm. Its mini build (~493 kB) handles mov, mp4, mkv, webm and m4v.
  - Its API: `getDecoderConfig('video')` returns a VideoDecoderConfig, and `seek('video', t)` returns EncodedVideoChunks. MIT licensed.
  - Its README says mp4box.js "only supports mp4 demux".
  - Bilibili and a Chrome sample run an FFmpeg-WASM demuxer in a worker that feeds WebCodecs ([chcunningham demo](https://chcunningham-samples.netlify.app/ffmpeg-wasm-demuxer/wasm_demuxer_demo)).
- Closing frames:
  - Hardware-backed VideoFrames come from a limited pool. If you do not `close()` them, decoding stalls and the video freezes ([OpenReplay, WebCodecs guide](https://blog.openreplay.com/real-time-video-processing-webcodecs-api/) [community]).
  - A Chromium media-dev code comment says every path must call `frame.close()` or "the GC won't be fast enough to recollect VideoFrames, and decoding can stall" ([Chromium media-dev thread](https://groups.google.com/a/chromium.org/g/media-dev/c/WGtGoYQzajw) [forum]).
  - The WebCodecs spec only says user agents may allocate resources such as GPU memory and hardware handles ([W3C WebCodecs](https://www.w3.org/TR/webcodecs/)).
- Firefox risk: the Rust `re_video` crate skips `VideoDecoder.close()` on Firefox. It cites "frequent tab crashes" on Firefox 140.0.4 ([re_video source](https://docs.rs/crate/re_video/latest/source/src/decode/webcodecs.rs) [community]).

**MSE / ManagedMediaSource**
- MSE in dedicated workers: Chrome since 108 ([MDN Media Source API](https://developer.mozilla.org/en-US/docs/Web/API/Media_Source_Extensions_API)). Can I use lists Safari as unsupported ([caniuse MSE in workers](https://caniuse.com/mdn-api_mediasource_worker_support)). Firefox has an open bug saying MSE in a Web Worker is not supported ([Mozilla bug 1906040](https://bugzilla.mozilla.org/show_bug.cgi?id=1906040)).
- ManagedMediaSource: supported in Safari 17.0+ (iOS 17.1+). Can I use lists Chrome and Firefox as unsupported in every listed version ([caniuse ManagedMediaSource](https://caniuse.com/mdn-api_managedmediasource)). MDN marks it limited availability and "available in dedicated web workers" ([MDN ManagedMediaSource](https://developer.mozilla.org/en-US/docs/Web/API/ManagedMediaSource)). The MDN worker note and Can I use's worker data are inconsistent for Safari; I did not resolve this.

**Concurrency limit**
- Chromium change (posted 8 April 2021): a cap of **75 WebMediaPlayers per frame on desktop and 40 on mobile**, set at the 99.9th percentile of observed usage. Players are described as "extremely heavy" and a common cause of long-tail memory use. Creating more players fails with "Player load failure: error creating media player" plus a console warning ([Chromium feature-media-reviews](https://groups.google.com/a/chromium.org/g/feature-media-reviews/c/ej_x3Ovqltw)). The thread page I read did not show whether or when it merged.

### Inferences
- Per-source default (inference):
  - UI or in-scene playback with sound, no frame-exact needs: use `<video>` (with MSE/hls.js/Shaka when adaptive). It gets hardware decode and A/V sync for free.
  - Scrubbing, timeline-locked cinematics, frame-exact seeks, or gapless loops: use WebCodecs, in a worker, with web-demuxer or mp4box.js.
- WebCodecs output is a stream of VideoFrames, which feeds `importExternalTexture({source: frame})` directly. The engine must then own a frame queue keyed by `timestamp` (microseconds) and close frames once they are no longer displayed.
- One `<video>` element per concurrently visible video is the practical unit. The 75-per-frame cap is unlikely to bind before hardware decoder or memory limits do.

### Gaps
- No primary source found for current (2026) `<video loop>` gap behaviour in Chrome, Firefox or Safari. The cited evidence is old.
- No published limit found for concurrent hardware decoder sessions per OS/GPU in Chrome, or for Android MediaCodec instance limits.

---

## 2. GPU paths in WebGPU: importExternalTexture and copyExternalImageToTexture

### Takeaway
- `importExternalTexture` is the zero-copy-capable path. It produces a `texture_external` (YUV planes plus conversion metadata), read via `textureSampleBaseClampToEdge` or `textureLoad`.
- Expiry: an import from an HTMLVideoElement expires automatically "in a task after it is imported". An import from a VideoFrame lives until `frame.close()`.
- The user agent may return the same object for an unchanged frame. Because of that, bind groups can be cached when object identity holds.
- Support (Dec 2026): Chrome/Edge full support from 144 (partial 113–143); Safari 26.0+; Firefox Windows and macOS only (Linux and Android missing).
- `copyExternalImageToTexture` with a `<video>` source does not work in Firefox. A VideoFrame source is also unfinished there.

### Cited Findings
**Spec rules, from the current [WebGPU spec](https://gpuweb.github.io/gpuweb/) §6.4–6.5, read 2026-12-18**
- Expiry:
  - HTMLVideoElement imports expire "automatically in a task after it is imported".
  - A VideoFrame import "expires (is destroyed) when, and only when, the source VideoFrame is closed".
  - Expired textures must be re-imported.
  - Automatic expiry runs on a dedicated "automatic expiry task source" at high priority (§3.10.2).
- Reuse: if the image contents match the most recent import with the same descriptor (label ignored), the user agent "may un-expire and return the same GPUExternalTexture object again, instead of creating a new one". Existing bind groups and render bundles stay usable in that case.
- Wording conflict: MDN says an HTMLVideoElement-sourced texture "expires as soon as it is used" and tells you to import immediately before creating the bind group ([MDN importExternalTexture](https://developer.mozilla.org/en-US/docs/Web/API/GPUDevice/importExternalTexture)). That differs from the spec's "in a task after it is imported". Treat the spec as normative.
- Descriptor: `source` (HTMLVideoElement | VideoFrame) and `colorSpace` (PredefinedColorSpace, default `"srgb"`).
- Conversion: contents are converted into `colorSpace` with **unpremultiplied alpha**. The result "may result in values outside of the range [0, 1]"; apply clamping after sampling if desired. Implementations may defer the conversion as a reference plus metadata instead of copying.
- Errors: a non-origin-clean source throws `SecurityError`. A source that fails the usability check (not loaded, or 0×0) gives a validation error and an invalid texture.
- Bindings: a `GPUTexture` or `GPUTextureView` is accepted in an `externalTexture` binding and behaves "like a GPUExternalTexture with a single RGBA plane and no crop, rotation, or color conversion".
- Sampling:
  - For multi-planar sources (Y+UV), the sampler is applied to each plane before the YUV→RGB conversion.
  - Whether sampling happens before or after colour conversion is implementation-dependent.
  - **Each external-texture binding consumes three sampled-texture bindings, one 3D-LUT texture binding, one sampler binding for the LUT, and one uniform buffer**, which counts against per-stage binding limits.
- Chrome 137 (May 26, 2025) shipped GPUTextureView for externalTexture bindings. A 2D, single-subresource view can be bound where a `texture_external` is expected. That means one shader handles both a video source and intermediate render textures without recompiling ([What's New in WebGPU 137](https://developer.chrome.com/blog/new-in-webgpu-137)).

**Chrome timeline** ([What's New in WebGPU index, 155–156 post](https://developer.chrome.com/blog/new-in-webgpu-155-156))
- 113: VideoFrame source for importExternalTexture ([113 post](https://developer.chrome.com/blog/new-in-webgpu-113)).
- 116: WebCodecs integration, and no throttling of a video that is being imported ([116 post](https://developer.chrome.com/blog/new-in-webgpu-116)).
- 118: copyExternalImageToTexture accepts HTMLImageElement and ImageData.
- 121: `display-p3` as a GPUExternalTexture colour space; WebGPU on Android.
- 133: external textures use VideoFrame `displaySize`; copyExternalImageToTexture handles non-default image orientation.
- 137: texture views in externalTexture bindings.
- 144 (Jan 7, 2026): WebGPU on Linux, staged rollout starting with Intel Gen12+ ([144 post](https://developer.chrome.com/blog/new-in-webgpu-144)).
- 147–148: Linux with NVIDIA on Wayland.
- Can I use marks importExternalTexture "partial" in Chrome/Edge 113–143 and "supported" from 144 ([caniuse](https://caniuse.com/mdn-api_gpudevice_importexternaltexture)).

**Zero-copy in Chrome**
- The intent-to-ship describes zero-copy sampling of YUV frame data as the design goal. The WebCodecs path is supported "where WebGPU is supported", at the time ChromeOS, macOS and Windows ([Blink Intent to Ship: WebGPU WebCodecs integration](https://groups.google.com/a/chromium.org/g/blink-dev/c/QLCfazM8XLQ); [113 post](https://developer.chrome.com/blog/new-in-webgpu-113)).
- I found no per-OS/GPU-vendor statement of when Chrome actually achieves zero-copy (D3D11 shared handles vs. IOSurface vs. Vulkan/VAAPI).

**Firefox**
- WebGPU platforms ([Mozilla dev-platform intent: macOS Tahoe ARM64](https://groups.google.com/a/mozilla.org/g/dev-platform/c/4m_SnGAGkEU); [Neowin on Firefox 147](https://www.neowin.net/amp/firefox-147-is-out-with-video-playback-improvements-better-picture-in-picture-and-more/) [community]; [Simon Willison on Firefox 141](https://simonwillison.net/2025/Jul/16/webgpu-firefox) [community]):
  - Windows: Firefox 141 (July 2025).
  - macOS Tahoe on ARM64: Firefox 145.
  - All Apple-Silicon macOS versions: Firefox 147.
  - Linux: no 2026 source confirms it shipped.
- External textures ([bug 1827116](https://bugzilla.mozilla.org/show_bug.cgi?id=1827116)):
  - Shipped by default on Windows ([bug 1983594](https://bugzilla.mozilla.org/show_bug.cgi?id=1983594); Firefox 144 per search summary) and on macOS (bug 1986246).
  - Missing on Linux ([bug 2008705](https://bugzilla.mozilla.org/show_bug.cgi?id=2008705), ASSIGNED) and Android (bug 2008706, NEW). The WebGPU video-upload sample fails on Linux with a shader validation error ([bug 2026570](https://bugzilla.mozilla.org/show_bug.cgi?id=2026570)).
  - The feature sits behind pref `dom.webgpu.external-texture.enabled` and is blocklistable ([bug 1982866](https://bugzilla.mozilla.org/show_bug.cgi?id=1982866)).
  - Import uses D3D shared handles on Windows ([bug 1983593](https://bugzilla.mozilla.org/show_bug.cgi?id=1983593)) and IOSurface on macOS (bug 1984688).
  - Still open: bug 1985586, "VideoFrame's HTMLVideoElement constructor always performs readback".
  - Can I use marks Firefox 144+ "partial".
- copyExternalImageToTexture in Firefox:
  - **HTMLVideoElement is not accepted** ([bug 1922098](https://bugzilla.mozilla.org/show_bug.cgi?id=1922098)). PlayCanvas video-texture demos fail with a TypeError ([bug 1975308](https://bugzilla.mozilla.org/show_bug.cgi?id=1975308), NEW, P3, no target version as of Dec 2026).
  - VideoFrame support is in progress (bug 1922100, ASSIGNED).
  - Workaround from the spark.js author: create an ImageBitmap per frame, "likely adds overhead" (bug 1975308 comments).

**Safari**
- Supported 26.0+ on macOS and iOS ([caniuse](https://caniuse.com/mdn-api_gpudevice_importexternaltexture)).
- [community] tfjs reports misaligned video frames on iOS 26 through the importExternalTexture path; they go away with the path disabled ([tfjs #8733](https://github.com/tensorflow/tfjs/issues/8733)).
- WebKit says `copyExternalImageToTexture` copies the PixelBuffer into the web process and calls writeTexture with the bytes ([WebKit bug 258637](https://bugs.webkit.org/show_bug.cgi?id=258637)). A related canvas-upload slowness bug notes little improvement in Safari 26.1 ([WebKit bug 294602](https://bugs.webkit.org/show_bug.cgi?id=294602)).

**copyExternalImageToTexture** ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/GPUQueue/copyExternalImageToTexture))
- Sources include HTMLVideoElement and VideoFrame, plus canvas, image, ImageBitmap, ImageData and OffscreenCanvas.
- Options: `source.flipY` (default false); `destination.colorSpace` ('srgb' | 'display-p3', default 'srgb'); `destination.premultipliedAlpha` (default false).
- Values outside [0, 1] are written only if the destination format can represent them; otherwise they are clamped.
- Destination requirements: usage must include COPY_DST and RENDER_ATTACHMENT; 2D, sampleCount 1.
- Allowed formats: r8unorm, r16float, r32float, rg8unorm, rg16float, rg32float, rgba8unorm(-srgb), bgra8unorm(-srgb), rgb10a2unorm, rgba16float, rgba32float.
- Throws SecurityError for cross-origin data. Works in workers.

### Inferences
- Bind-group strategy (inference from the spec's reuse clause):
  - Each frame, call `importExternalTexture`.
  - If the returned object `===` last frame's object, reuse the cached bind group. Otherwise rebuild only the small bind group that holds the external texture.
  - Keep video textures in their own bind group (e.g., group 3) so material/scene groups are untouched.
- Binding budget: one `texture_external` costs 4 sampled textures (3 planes + LUT), 1 sampler and 1 uniform buffer. With WebGPU's default `maxSampledTexturesPerShaderStage` of 16 (background knowledge, not re-verified here), a material can hold at most a few external textures.
- Mips, wrap modes and post-processing: external textures cannot be mipmapped (no mip levels; base level only by name). Where a video needs mips (minified in-scene screens) or repeat/mirror wrapping, render the external texture once per new frame into an engine-owned `rgba8unorm`/`rgba16float` texture and generate mips there. That copy is also needed for the WebGL2 fallback and for Firefox Linux/Android.
- Firefox WebGPU fallback order (inference):
  1. `importExternalTexture` (Windows/macOS).
  2. Otherwise `createImageBitmap(video)` → `copyExternalImageToTexture`.
  3. Otherwise fall back to WebGL2.
- VideoFrame-sourced imports never expire until `close()`. The engine must close the previous frame after the GPU work that sampled it is submitted. Closing a frame expires its texture, so the bind group that referenced it becomes invalid for later submits.

### Gaps
- No published benchmark of importExternalTexture vs. copyExternalImageToTexture vs. texImage2D at 1080p or 4K in any browser.
- No primary source on which Chrome OS/GPU combinations are truly zero-copy, versus an internal GPU copy or a CPU readback (e.g., software-decoded VP9/AV1 frames).
- Whether `importExternalTexture` preserves the alpha plane of VP9-alpha `<video>` in Chrome is not documented. The spec only says conversion is to unpremultiplied alpha.

---

## 3. GPU paths in WebGL2: texImage2D/texSubImage2D with video or VideoFrame

### Takeaway
Chromium has had a GPU-to-GPU fast path for hardware-decoded `<video>` → `texImage2D` since about 2016, with a fallback to a software (CPU) path. Safari's WebGL video uploads have been reported as slow in historical bugs. No WebGL video-texture extension has shipped; WEBGL_video_texture and WEBGL_webcodecs_video_frame are unratified proposals. Pixel-store defaults: FLIP_Y false, PREMULTIPLY false, COLORSPACE_CONVERSION BROWSER_DEFAULT.

### Cited Findings
- Chromium's fast path:
  - `texImageHelperHTMLVideoElement` tries a GPU-to-GPU copy for `GL_TEXTURE_2D` first and falls back to the software path ([Chromium review 2476693002](https://codereview.chromium.org/2476693002)).
  - Colour-space conversion happens in `paintCurrentFrameInContext()`, so the copy is a straight GPU-to-GPU transfer ([Chromium review 2428263004](https://codereview.chromium.org/2428263004)).
  - The path was originally proposed for hardware-decoded video. Software-decoded formats such as YV12 did not use it ([WebKit bug 111126](https://bugs.webkit.org/show_bug.cgi?id=111126), 2013, historical).
- Firefox: its WebGL video fast path was once blocked by a premultiply-alpha mismatch, later worked around ([Mozilla bug 1307342](https://bugzilla.mozilla.org/show_bug.cgi?id=1307342)). Firefox accepts VideoFrame as a `gl.texImage2D` source ([bug 1975308 comments](https://bugzilla.mozilla.org/show_bug.cgi?id=1975308)).
- Pixel-store defaults ([MDN pixelStorei](https://developer.mozilla.org/en-US/docs/Web/API/WebGLRenderingContext/pixelStorei)): `UNPACK_FLIP_Y_WEBGL` false; `UNPACK_PREMULTIPLY_ALPHA_WEBGL` false; `UNPACK_COLORSPACE_CONVERSION_WEBGL` = `BROWSER_DEFAULT_WEBGL` (or `NONE`).
- Extensions:
  - WEBGL_video_texture is still in the Khronos proposals folder. Its design is `shareVideoImageWEBGL`/`releaseVideoImageWEBGL` with a dedicated sampler type ([Khronos registry](https://registry.khronos.org/webgl/extensions/proposals/WEBGL_video_texture)).
  - WEBGL_webcodecs_video_frame is marked "DO NOT IMPLEMENT!!!" ([Khronos registry](https://registry.khronos.org/webgl/extensions/proposals/WEBGL_webcodecs_video_frame/)).
- Measurements:
  - [community/Chromium list] Copying 4K Canvas2D content into a WebGL texture on an M2 Mac took ~20 ms, versus ~0.35 ms for a native Metal copy of the same buffer ([Chromium graphics-dev thread](https://groups.google.com/a/chromium.org/g/graphics-dev/c/pjXEk2o4aZE)). This is a canvas source, not video.
  - Safari: about 72 ms to upload one video frame. On iPad with a 4K source: ~5 ms for `createImageBitmap` and ~36 ms for `texSubImage2D` into an existing 2048² texture ([WebKit bug 234920](https://bugs.webkit.org/show_bug.cgi?id=234920) / [WebKit bug 235043](https://bugs.webkit.org/show_bug.cgi?id=235043)). These numbers come from search snippets; I did not verify which number belongs to which bug, and both bugs date from about 2022 (historical).

### Inferences
- In the WebGL2 fallback, use `texSubImage2D` into a preallocated texture of the video's size. Upload only when rVFC (section 4) reports a new frame. The upload yields RGB (the YUV→RGB conversion is done by the browser), so the shader sees an ordinary sampler2D, and mips can be generated with `generateMipmap` if needed.
- Flip handling: set `UNPACK_FLIP_Y_WEBGL` per upload, or flip UVs in the shader, to match the engine's existing canvas-upload convention. On the WebGPU side, `flipY` in `copyExternalImageToTexture` does the same. `texture_external` cannot be flipped at import, so flip UVs there.

### Gaps
- No current (2025–2026) measurement of Chrome, Firefox or Safari `texImage2D(video)` cost at 1080p or 4K.
- No source read on how `UNPACK_COLORSPACE_CONVERSION_WEBGL`/`unpackColorSpace` interacts with video (BT.709 → sRGB) in each browser.

---

## 4. Frame timing: requestVideoFrameCallback, avoiding redundant uploads, rAF sync

### Takeaway
`requestVideoFrameCallback` (rVFC) is in all four engines: Chrome/Edge 83, Safari 15.4, Firefox 132 (Oct 29, 2024). It fires once per new frame sent to the compositor, capped at the display rate, and reports `mediaTime` and `presentedFrames`. That is exactly what an engine needs to mark a video texture dirty and skip uploads of unchanged frames. With WebCodecs, `VideoFrame.timestamp` (microseconds) plays the same role.

### Cited Findings
- Support: Chrome 83, Edge 83, Firefox 132, Safari 15.4 ([web.dev rVFC](https://web.dev/articles/requestvideoframecallback-rvfc)). Firefox 132 was released Oct 29, 2024 and includes `cancelVideoFrameCallback()` ([MDN Firefox 132 notes](https://developer.mozilla.org/en-US/docs/Mozilla/Firefox/Releases/132)). Firefox improved `mediaTime` accuracy and added the WebRTC fields in the same branch ([Mozilla bug 1919367](https://bugzilla.mozilla.org/show_bug.cgi?id=1919367)).
- Timing: the callback runs "in the rendering steps when a new video frame is sent to the compositor". Its effective rate is the lesser of the video's rate and the browser's rate (a 25 fps video at 60 Hz fires at 25 Hz; a 120 fps video at 60 Hz fires at 60 Hz). It may be one vsync late, and everything is "best effort" ([web.dev](https://web.dev/articles/requestvideoframecallback-rvfc)).
- Metadata fields ([web.dev](https://web.dev/articles/requestvideoframecallback-rvfc)):
  - `presentationTime`, `expectedDisplayTime`.
  - `width`/`height`: media pixels, which can differ from `videoWidth`/`videoHeight` for anamorphic video.
  - `mediaTime`: the recommended reproducible frame identity.
  - `presentedFrames`: detects missed frames.
  - `processingDuration`.
  - WebRTC only: `captureTime`, `receiveTime`, `rtpTimestamp`.

### Inferences
- Engine pattern for `<video>` sources:
  - In the rVFC callback, record `mediaTime` and `presentedFrames` and set `dirty = true`.
  - In the engine's rAF loop, re-upload (WebGL2/copy path) only when dirty.
  - For `importExternalTexture`, re-import each rendered frame anyway, because HTMLVideoElement imports expire. Rely on object identity (section 2) to skip bind-group rebuilds.
- Re-register rVFC inside each callback; it is one-shot, like rAF.
- For WebCodecs, the engine picks the frame whose `timestamp` ≤ the audio/master clock and closes older ones. This keeps frame selection deterministic and frame-accurate.

### Gaps
- Whether rVFC fires for `<video>` elements that are not attached to the DOM, or are hidden, in each browser was not verified. This matters for in-scene video whose element is never displayed.

---

## 5. Codecs: Electron 45 vs. Chrome, Edge, Firefox, Safari; MediaCapabilities; portable delivery format

### Takeaway
- Electron's build args turn on proprietary codecs (`proprietary_codecs = true`, `ffmpeg_branding = "Chrome"`), so stock Electron decodes H.264 and AAC in software.
- HEVC is hardware-only (Electron 22+ on macOS, Windows, Linux-VAAPI) with no software fallback.
- AV1, VP8, VP9 and Opus come with Chromium.
- Portable late-2026 choice: H.264/AAC MP4 as the universal baseline, with AV1 or VP9 as efficient options gated by `MediaCapabilities.decodingInfo`. HEVC is hardware- and OS-dependent everywhere.

### Cited Findings
- Electron build args on `main`: `proprietary_codecs = true`, `ffmpeg_branding = "Chrome"`, `enable_widevine = true`, `enable_cdm_host_verification = false` ([electron/build/args/all.gn](https://github.com/electron/electron/blob/main/build/args/all.gn)). A FreeBSD Electron port also says "by default, Electron builds ffmpeg with proprietary codecs enabled" ([FreeBSD port patch](https://cgit-dev.freebsd.org/ports/plain/devel/electron34/files/patch-electron_build_args_release.gn)).
- Chromium baseline: Chromium builds have H.264/AAC disabled unless built with `proprietary_codecs=true ffmpeg_branding="Chrome"` ([Chromium media-dev](https://groups.google.com/a/chromium.org/g/media-dev/c/WzBq6R0s68Y); [CEF issue 3559](https://github.com/chromiumembedded/cef/issues/3559)). Chromium's codec list calls H.265/HEVC "Proprietary, limited to Google Chrome, requires hardware support" ([chromium.org audio-video](https://www.chromium.org/audio-video/)).
- HEVC facts from [StaZhu/enable-chromium-hevc-hardware-decoding](https://github.com/StaZhu/enable-chromium-hevc-hardware-decoding) [community, detailed]:
  - Chrome:
    - Hardware decode on by default from Chrome 107; Linux from 108 (VAAPI only).
    - **Electron 22.0.0+ includes HEVC hardware decode on macOS, Windows and Linux (VAAPI)**; Electron 33+ adds hardware encode on macOS and Windows.
    - No software HEVC decode in stock Chrome, Edge or Electron.
    - On Windows, Chrome uses D3D11VA and needs no extra install.
    - Requirements: macOS 11+; profiles Main, Main10 and Main Still Picture up to 8192²; Rext partial.
    - HDR: PQ, HLG and Dolby Vision 8.1/8.4 on mac and Windows. HDR10+ falls back to HDR10 on Windows.
  - Edge and Firefox's Media Foundation path needs the HEVC Video Extension.
  - Detection: `decodingInfo`, `MediaSource.isTypeSupported('hev1…')`, `canPlayType`, or `VideoDecoder.isConfigSupported({hardwareAcceleration:'prefer-hardware'})`.
- Firefox HEVC:
  - Hardware HEVC playback on Windows from Firefox 134 ([Neowin](https://www.neowin.net/news/firefox-134-finally-gets-windows-hardware-h265-support-improves-popup-blocking-and-more/) [community]).
  - It relies on Media Foundation. Some Windows versions lack the decoder and need an update or the paid HEVC Video Extensions ([Mozilla support: audio and video in Firefox](https://support.mozilla.org/en-US/kb/audio-and-video-firefox)).
  - Firefox's Windows HEVC does not render HLG/PQ correctly (StaZhu, above).
- Safari AV1: hardware decode only on newer Apple devices (iPhone 15 Pro, M3 Macs). Other Apple devices need HEVC ([Jake Archibald, 5 Aug 2024](https://jakearchibald.com/2024/video-with-transparency/)).
- `MediaCapabilities.decodingInfo()` ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/MediaCapabilities/decodingInfo)):
  - Input `type`: 'file' | 'media-source' | 'webrtc'.
  - Result: `supported`, `smooth`, `powerEfficient`, and `keySystemAccess`.
  - Supported configurations report `smooth`/`powerEfficient` as true "until device stats have been recorded".
  - Available in workers. Baseline "widely available" since January 2020.

### Inferences
- Electron vs. Chrome codec parity (inference): Electron 45 should decode H.264, AAC, MP3, VP8, VP9, AV1 (dav1d software, or hardware where present), Opus, Vorbis and FLAC like Chrome. It decodes HEVC only with hardware. The `main` branch args are assumed to apply to the 45-x-y branch; I did not read that branch.
- Recommended delivery set (inference):
  1. H.264 High (8-bit) + AAC-LC in fragmented MP4 as the always-works baseline, including Firefox Linux and older Safari.
  2. AV1 (WebM or MP4) as the bandwidth-efficient primary where `decodingInfo` reports `powerEfficient` (hardware). Software dav1d at 4K is CPU-heavy.
  3. VP9 for WebM alpha (section 6).
  4. HEVC only as an Apple-alpha or HDR special case.
- The engine should call `decodingInfo` per source with the real resolution, framerate and bitrate, and use `powerEfficient` to choose AV1 vs. H.264.

### Gaps
- No primary Electron doc or release note lists the supported codecs; the facts above are build args plus a community repo.
- No per-browser table of AV1 hardware decode by GPU.
- Opus in MP4 and FLAC support per browser were not re-verified.

---

## 6. Alpha (transparent) video

### Takeaway
Native alpha is fragmented:
- VP8/VP9-alpha WebM works in Chrome and Firefox (Firefox Android stalls), but not in Safari as of Aug 2026.
- HEVC-with-alpha is effectively Apple-only.
- AV1 has no alpha in video containers.
- WebCodecs `VideoDecoder` has no built-in way to decode WebM alpha.

The portable answer is packed ("stacked") alpha: colour on top and alpha as greyscale below in one opaque video, composited in a shader. It is also the smallest option.

### Cited Findings
- Browser support ([Jake Archibald, "Video with alpha transparency on the web", 5 Aug 2024](https://jakearchibald.com/2024/video-with-transparency/)):
  - Chrome and Firefox play VP9-alpha WebM. Safari plays VP9 but not VP9 with transparency ([WebKit bug 275908](https://bugs.webkit.org/show_bug.cgi?id=275908)).
  - Safari plays HEVC-alpha in MOV; alpha there is an Apple extension.
  - AV1 "doesn't support transparency" except inside AVIF.
- Known bugs (same article): Chrome Android had wrong alpha with native VP9 (fixed in Canary in 2024; historical). Firefox Android often stalls on VP9-alpha ([Bugzilla 1905878](https://bugzilla.mozilla.org/show_bug.cgi?id=1905878)). Animated AVIF struggles to reach 60 fps even on high-end laptops.
- Sizes for the same clip (same article):

  | Encoding | Size |
  |---|---|
  | VP9 alpha | ~1.1 MB |
  | HEVC alpha | ~3.4 MB |
  | Animated AVIF | ~504 kB |
  | **Stacked-alpha AV1** | **~460 kB** (alpha half adds only ~8 kB) |
  | Stacked HEVC fallback | ~1.14 MB |

- Stacked-alpha method (same article): the video is double height. A WebGL shader combines the halves; the source is built with ffmpeg `vstack`. 10-bit encoding is recommended to reduce banding. HEVC-alpha encoding is practical only on macOS (Apple Compressor; ffmpeg `hevc_videotoolbox` files are about 2× larger). Published as the `stacked-alpha-video` web component.
- [community] An Aug 2026 guide says Safari "still does not support VP9/WebM transparency" and links a fix to the Safari 27 beta ([Rotato](https://rotato.app/blog/transparent-videos-for-the-web)). WebKit work on WebM/VP9 playback behind a feature flag landed in Nov 2025 ([WebKit bug 302554](https://bugs.webkit.org/show_bug.cgi?id=302554)).
- WebCodecs alpha:
  - Alpha-capable pixel formats and `alphaSideData` exist in `EncodedVideoChunkMetadata`, but `VideoDecoder` "doesn't have a way to decode alpha"; maintainers called it in the works (c. 2023) ([w3c/webcodecs #200](https://github.com/w3c/webcodecs/issues/200)).
  - WebM stores alpha as a separate VP8/VP9 bitstream in BlockAdditional (BlockAddID 1) ([webm-discuss](https://groups.google.com/a/webmproject.org/g/webm-discuss/c/abY_tMwYmBU)). Chromium's libvpx path decodes Y/U/V with one decoder instance and alpha with another ([Chromium review 1561703002](https://codereview.chromium.org/1561703002)).
- [community] HEVC-alpha through WebCodecs is said to decode with alpha preserved on macOS (10-bit + alpha needs Chrome 108+) ([StaZhu](https://github.com/StaZhu/enable-chromium-hevc-hardware-decoding)).
- The WebGPU spec converts external textures to unpremultiplied alpha ([WebGPU spec §6.4](https://gpuweb.github.io/gpuweb/)). `copyExternalImageToTexture` defaults to `premultipliedAlpha: false` ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/GPUQueue/copyExternalImageToTexture)).

### Inferences
- In WebGPU the stacked-alpha shader is trivial: sample `texture_external` twice (uv.y×0.5 and 0.5+uv.y×0.5) and take alpha from the lower half's luma. This works with any opaque codec, so the engine's codec choice (section 5) is unchanged. One caveat: with chroma subsampling and bilinear filtering, a half-texel guard band between halves avoids bleed. This is the standard technique, not verified against a source here.
- Native VP9-alpha via `<video>` → `importExternalTexture` may or may not carry alpha, depending on whether Chrome's I420A frames map to a plane the external texture exposes. This is unverified, so treat native alpha as "test per browser". Default to stacked alpha.
- With WebCodecs + WebM alpha you would run two `VideoDecoder`s (colour and BlockAdditional alpha) and combine them in a shader: two external textures, 8 sampled-texture slots.

### Gaps
- No source confirms alpha preservation through `importExternalTexture`/`copyExternalImageToTexture` for VP9-alpha or HEVC-alpha `<video>` in Chrome, Firefox or Safari.
- No confirmed Safari release with VP9-alpha as of 2026-12-18.

---

## 7. Streaming: hls.js / dash.js / Shaka over MSE, native HLS in Chromium, low-latency, WebRTC, CORS, EME/DRM

### Takeaway
- Chrome desktop shipped native HLS playback in `<video>` from Chrome 142 (rollout began in 141, around late 2025); Edge 142+ too. Firefox still has none; Safari always has.
- hls.js, dash.js and Shaka over MSE remain the portable path.
- LL-HLS achieves about 4–7 s in practice, versus 25–30 s for standard HLS. Sub-second needs WebRTC.
- DRM (EME) frames are blacked out for canvas/texture readback by design.
- Stock Electron has no Widevine CDM; castLabs ECS provides one.

### Cited Findings
- Native HLS:
  - Chrome desktop not supported 4–141, supported 142+ ([caniuse HLS](https://caniuse.com/http-live-streaming)).
  - Reported for Windows, macOS, Linux and ChromeOS; Edge 142+ inherits it; `.m3u8` links no longer download ([Tech-ish, 8 Dec 2025](https://tech-ish.com/2025/12/08/google-chrome-microsoft-edge-chromium-native-hls-playback-desktop) [community]).
  - Mux's incident note says the rollout began in Chrome 141 and that 142 was "actively rolling out with native HLS enabled by default" ([Mux incident via isdown](https://isdown.app/status/mux/incidents/464835-investigating-elevated-playback-errors) [community]).
  - Pre-release flag: `ENABLE_HLS_DEMUXER` ([Windows Report](https://windowsreport.com/chrome-on-desktop-to-finally-support-native-hls-playback/) [community]). Tracking issue: [issues.chromium.org/40057824](https://issues.chromium.org/issues/40057824).
  - Can I use lists Firefox desktop as unsupported through 165.
- LL-HLS:
  - Mux's LL-HLS reaches 4–7 s in North America and Western Europe; standard HLS is typically 25–30 s glass-to-glass ([Mux live latency docs](https://www.mux.com/docs/live-streaming-latency)).
  - Mux needs hls.js ≥ 1.1.5 for LL-HLS ([Mux](https://www.mux.com/docs/live-streaming-latency); [Mux launch post, Sep 2021](https://www.mux.com/blog/introducing-low-latency-live-streaming)).
  - Apple's LL-HLS design goal was 1–2 s from live at scale ([WWDC19 session 502](https://developer.apple.com/wwdc19/502)).
  - hls.js has `lowLatencyMode`, `liveSyncDuration` and `liveMaxLatencyDuration`. Its LatencyController can raise target latency by 1 s after each stall ([hls.js issue 6350](https://github.com/video-dev/hls.js/issues/6350); [Akamai AMP docs](https://docs.player.akamai.com/amp-web-sdk/latest/amp-core/17-low-latency.html)).
- EME/DRM:
  - Firefox has a test that canvas capture of encrypted media is blacked out ([searchfox test_eme_canvas_blocked.html](https://searchfox.org/firefox-main/source/dom/media/test/test_eme_canvas_blocked.html)).
  - A W3C canvas thread (2014) says drawImage cannot access protected frames if the CDM forbids it, and that the restriction is "required by CDM vendors" rather than EME itself ([public-canvas-api](https://lists.w3.org/Archives/Public/public-canvas-api/2014JanMar/0044.html)).
- Electron and Widevine:
  - Electron's build args set `enable_widevine = true` ([all.gn](https://github.com/electron/electron/blob/main/build/args/all.gn)), but the Widevine CDM component is not shipped.
  - castLabs ECS is the fork that enables Widevine via the Component Updater ('wvcus' series since v16). The CDM installs on first launch, and apps must wait for a `widevine-ready` event ([castlabs/electron-releases](https://github.com/castlabs/electron-releases)).
  - [community] AUR shows ECS builds for Electron 43 (July 2026) ([AUR electron43-castlab-bin](https://aur.archlinux.org/packages/electron43-castlab-bin)).

### Inferences
- MSE-based players fetch segments with XHR/fetch. Cross-origin segment hosts must send CORS headers or the fetch itself fails. The resulting `<video>` (MediaSource blob URL) is then origin-clean, so it can be imported into WebGPU/WebGL (inference).
- Native HLS (Safari, Chrome 142+) fetches segments through the media stack. The playlist and segments then need `crossOrigin="anonymous"` plus ACAO for texture use, just like a plain cross-origin file (inference).
- Whether Electron 45 (Chromium 156) enables Chrome's built-in HLS player is unknown. It may be gated by a feature flag or field trial (inference). Use hls.js in Electron unless tested otherwise.
- Protected (EME) video cannot be an engine texture in WebGL or WebGPU. Expect black or tainted frames, a SecurityError, or overlay-only presentation. DRM'd content can only be shown as a DOM `<video>` layer composited by the browser (inference from the canvas evidence).
- WebRTC as a source: a remote `MediaStreamTrack` attached to `<video srcObject>` uses the same rVFC/import path, and rVFC adds `captureTime`, `receiveTime` and `rtpTimestamp` (section 4). Alternatively, use MediaStreamTrackProcessor (section 8).

### Gaps
- No chromestatus or Chrome release-note entry was retrieved for native HLS. Codec and container limits (TS vs. fMP4) and Electron behaviour are unverified.
- dash.js and Shaka specifics (DASH-LL latency) were not researched in this pass.
- No primary statement that `importExternalTexture` rejects EME video in Chrome.

---

## 8. Live sources: getUserMedia, getDisplayMedia, Electron desktopCapturer, Breakout Box

### Takeaway
- `getDisplayMedia` needs transient user activation, cannot persist permission, and is blocked by Permissions Policy in iframes unless delegated.
- Electron routes `getDisplayMedia` through `session.setDisplayMediaRequestHandler` + `desktopCapturer`. System-audio loopback is Windows-only; macOS uses the CoreAudio Tap.
- `MediaStreamTrackProcessor`: Chrome exposes it on Window (since 94); Safari 18+ is worker-only and spec-conformant; Firefox has not shipped it.

### Cited Findings
- getDisplayMedia ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getDisplayMedia)):
  - Requires transient activation, otherwise `InvalidStateError`.
  - Secure context only. Permission "cannot be persisted"; users are prompted every time.
  - `NotAllowedError` when denied or blocked by Permissions Policy.
  - Options: `preferCurrentTab`, `selfBrowserSurface`, `systemAudio`, `surfaceSwitching`, `monitorTypeSurfaces`, `windowAudio`. In Chrome, `systemAudio:'include'` does not guarantee audio.
- Electron capture ([Electron desktopCapturer](https://www.electronjs.org/docs/latest/api/desktop-capturer); [Electron session](https://www.electronjs.org/docs/latest/api/session)):
  - desktopCapturer is main-process only.
  - `setDisplayMediaRequestHandler(handler, {useSystemPicker})` → `callback({video: source, audio: 'loopback' | 'loopbackWithMute' | WebFrameMain})`.
  - Loopback audio is "currently supported only on Windows". `useSystemPicker` is experimental, macOS 15+.
  - macOS 14.2+ needs `NSAudioCaptureUsageDescription`, or the audio track starts ended with no error. Electron 39+ uses the CoreAudio Tap API by default, and "as of Electron 45, the flag that allowed opting back in has been removed upstream".
  - Linux PipeWire returns a single source. macOS 10.15+ needs screen-recording consent (`systemPreferences.getMediaAccessStatus`).
  - Passing a WebFrameMain captures the whole containing tab, so an iframe could capture its embedder. Check `request.frame`.
- Electron permissions ([Electron session](https://www.electronjs.org/docs/latest/api/session)):
  - `setPermissionRequestHandler` permission names include `media` (camera, mic, speakers), `display-capture` and `speaker-selection`.
  - You must also implement `setPermissionCheckHandler`, because many APIs check first and request only if the check is denied. Check details include `mediaType`, `isMainFrame`, `embeddingOrigin` and `securityOrigin`.
- Breakout Box:
  - Safari 18 shipped MediaStreamTrack processing in dedicated workers. Can I use lists MediaStreamTrackProcessor and VideoTrackGenerator as supported in Safari 18+ ([caniuse MSTP](https://caniuse.com/mdn-api_mediastreamtrackprocessor); [caniuse VideoTrackGenerator](https://caniuse.com/mdn-api_videotrackgenerator)).
  - Chrome's older form (Chromium 94) is exposed on Window rather than DedicatedWorker; MDN warns that exposure differs ([MDN MediaStreamTrackProcessor](https://developer.mozilla.org/en-US/docs/Web/API/MediaStreamTrackProcessor)).
  - Firefox: Mozilla planned to ship (2024 blog), but Can I use shows it unsupported ([Mozilla WebRTC blog](https://blog.mozilla.org/webrtc/unbundling-mediastreamtrackprocessor-and-videotrackgenerator/)).
  - The audio path needs AudioData (Safari 26+) per the same blog.

### Inferences
- Portable live-video path (inference): put the `MediaStream` into a hidden `<video srcObject>`, then use rVFC + `importExternalTexture` or `copyExternalImageToTexture`. That works in all four engines. Use MSTP → VideoFrame only as an optimisation: in a worker on Safari and Chrome, on Window in Chrome.
- Embedded web player: a cross-origin iframe needs the embedder to delegate the features, e.g. `allow="camera; microphone; display-capture; autoplay"`. The directive names come from background knowledge consistent with MDN's Permissions-Policy reference; I did not re-verify them in this pass.

### Gaps
- Directive-level confirmation of `display-capture`/`camera`/`microphone` delegation in cross-origin iframes per browser was not retrieved.
- Electron's default when no permission handlers are set was not stated in the session docs I read.

---

## 9. Autoplay policies

### Takeaway
- Muted autoplay is allowed everywhere: Chrome always; Safari with `muted playsinline`, except in Low Power Mode; Firefox for inaudible media.
- Sound needs a user gesture, or MEI/PWA status in Chrome. A cross-origin iframe needs `allow="autoplay"` from an embedder that itself has the permission.
- Electron windows default to `autoplayPolicy: 'no-user-gesture-required'`, so the desktop shell autoplays with sound.
- An `AudioContext` created before a gesture starts `suspended` and must be resumed from one.

### Cited Findings
- Chrome ([Chrome autoplay policy](https://developer.chrome.com/blog/autoplay); policy since Chrome 66, Apr 2018; Web Audio rules since Chrome 71):
  - Muted autoplay is always allowed.
  - Sound is allowed after user interaction with the domain, or when the desktop MEI threshold is crossed, or when the PWA is installed (desktop) or added to the home screen (mobile).
  - MEI counts playback longer than 7 s, with unmuted audio, in an active tab, with video larger than 200×140. Users can inspect it at `about://media-engagement`.
  - Cross-origin iframes need `allow="autoplay"`, and the top-level origin must itself have permission. Same-origin iframes are allowed by default.
  - On failure, `play()` rejects with `NotAllowedError`.
  - An AudioContext created before a gesture is "suspended"; call `resume()` after a gesture, or `start()` on an attached node.
  - Enterprise policies: `AutoplayAllowed`, `AutoplayAllowlist`.
- Firefox:
  - Blocks audible autoplay by default ([Mozilla support](https://support.mozilla.org/kb/block-autoplay)).
  - Pref `media.autoplay.default`: 0 allow, 1 block audible, 5 block all ([Mozilla wiki, c. 2020](https://wiki.mozilla.org/Media/block-autoplay)).
  - Blocking is not applied when the video has no audio track or the audio is muted ([MDN Autoplay guide](https://developer.mozilla.org/en-US/docs/Web/Media/Autoplay_guide)).
- Safari [community]:
  - Blocks video with sound by default, with a per-site user setting.
  - Muted autoplay needs `muted`; iPhone also needs `playsinline`.
  - Low Power Mode pauses autoplay even for muted video ([Apple Developer Forums](https://developer.apple.com/forums/thread/709821); [Vimeo help](https://help.vimeo.com/hc/en-us/articles/29677068222737)).
- Electron: `webPreferences.autoplayPolicy` accepts `no-user-gesture-required`, `user-gesture-required` or `document-user-activation-required`; **default `no-user-gesture-required`**. `backgroundThrottling` defaults to true ([Electron WebPreferences](https://www.electronjs.org/docs/latest/api/structures/web-preferences)).

### Inferences
- In the web player, start every video muted, gate audio on the first `pointerdown`/`keydown`, and call `audioContext.resume()` plus `video.muted = false` in that handler. The embed script must emit `allow="autoplay"` (plus capture features if used) on its iframe.
- In Electron, autoplay is a non-issue, but `backgroundThrottling: true` may throttle rAF/rVFC when the window is hidden. Background-throttling interactions with rVFC were not verified.

### Gaps
- No Apple/WebKit primary doc retrieved for Safari's 2026 autoplay rules. Firefox Android's muted-autoplay behaviour is reported inconsistently.

---

## 10. Security: CORS taint, blob:/data:, Electron custom protocols and Range requests

### Takeaway
- A cross-origin video without CORS makes WebGL `texImage2D` throw SecurityError, makes WebGPU `importExternalTexture`/`copyExternalImageToTexture` throw SecurityError, and makes `MediaElementAudioSourceNode` output silence.
- The fix is `crossOrigin="anonymous"` on the element plus `Access-Control-Allow-Origin` on the server, including on every redirect hop.
- Electron custom protocols that serve media should be registered with the `stream: true` privilege. The handler must implement HTTP Range/206 itself for seeking (inference).

### Cited Findings
- WebGPU disallows uploading non-origin-clean image sources (§3.9). `importExternalTexture` throws `SecurityError` if the source is not origin-clean (§6.4.1) ([WebGPU spec](https://gpuweb.github.io/gpuweb/)). `copyExternalImageToTexture` throws `SecurityError` for cross-origin data ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/GPUQueue/copyExternalImageToTexture)).
- A cross-origin redirect produced Web Audio silence in WebKit, through the `wouldTaintOrigin` check ([WebKit bug 214932](https://bugs.webkit.org/show_bug.cgi?id=214932)). Redirect chains therefore matter.
- Electron:
  - `protocol.handle(scheme, req => Response)`; serve files via `net.fetch('file://…')`.
  - `<video>`/`<audio>` "expect protocols to buffer their responses by default"; "the stream flag configures those elements to correctly expect streaming responses" ([Electron protocol](https://www.electronjs.org/docs/latest/api/protocol)).
  - The page says nothing about Range headers or 206 responses.

### Inferences
- In Electron, register the app scheme with `{standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true}` via `protocol.registerSchemesAsPrivileged`, before `app.ready`.
- For packed archives (videos inside a pak), the `protocol.handle` callback must parse `Range: bytes=a-b` and return `206` with `Content-Range`, `Accept-Ranges: bytes` and a correct `Content-Length`. Otherwise `<video>` may be unable to seek, or may download the whole file. Whether `net.fetch('file://')` honours Range automatically was not confirmed.
- Same-origin, `blob:` (from `URL.createObjectURL` of fetched or packed bytes) and MSE object URLs are origin-clean. A `blob:` URL of a whole file avoids Range handling but holds the entire file in memory; MSE avoids that for long videos. This is background knowledge, not re-verified here.

### Gaps
- No source checked for `net.fetch` Range support or Electron-specific 206 behaviour.
- No source checked for `data:` URL media taint rules in each browser.

---

## 11. Colour: BT.709, range, HDR, VideoFrame.colorSpace; implications for manual pow(2.2)

### Takeaway
- `importExternalTexture` and `copyExternalImageToTexture` output **gamma-encoded RGB in the requested PredefinedColorSpace** ('srgb' default, or 'display-p3' since Chrome 121), already converted from the video's YUV matrix and range.
- With an `-unorm` (non-srgb) destination, the engine's `pow(x, 2.2)` decode applies to the result exactly as for canvases.
- HDR (PQ/HLG) has no standard tone mapping on import. Chromium maps PQ 0.581 (203 nits) to SDR white when it does not tone-map. Values above 1 can appear in external textures but are clamped in rgba8unorm copies. A headroom parameter (gpuweb #5236) was still being debated in Aug 2025.

### Cited Findings
- `importExternalTexture` converts contents into `colorSpace` with unpremultiplied alpha, which "may result in values outside of the range [0, 1]". Clamping can be applied after sampling ([WebGPU spec §6.4](https://gpuweb.github.io/gpuweb/)). Conversions that are identity operations should be elided (§3.11.2).
- `copyExternalImageToTexture` with `colorSpace: 'srgb' | 'display-p3'` writes out-of-range values only if the format can represent them, otherwise clamps ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/GPUQueue/copyExternalImageToTexture)). Destination formats include `rgba16float`, so a float destination can keep wide-gamut or HDR excursions.
- Chrome 121: `display-p3` as a GPUExternalTexture colour space ([WebGPU index, 155–156 post](https://developer.chrome.com/blog/new-in-webgpu-155-156)).
- HDR mapping: a Chromium commit says that in contexts with no tone mapping, "including texture import to WebGL or WebGPU", a PQ signal of 0.581 (203 nits) maps to SDR white ([Chromium commit 4ec54d5](https://chromium.googlesource.com/chromium/src/+/4ec54d519e9469ab0f6d010b51da89914fc009ad)).
- Headroom proposal: the WebGPU group discussed adding an HDR headroom parameter to `importExternalTexture`/`copyExternalImageToTexture` (issue #5236). The default (Infinity vs. clip) was debated: "if you set headroom=infinity, the image will just get clipped to 1.0" ([GPU Web minutes 2025-08-20](https://github.com/gpuweb/gpuweb/wiki/GPU-Web-2025-08-20)). The Chrome 155–156 post does not mention headroom shipping.
- Firefox: bugs report HLG/PQ video in WebGPU not handled correctly, and a code path that hardcodes colour identity and discards the source primaries/transfer ([Mozilla bug 2024870](https://bugzilla.mozilla.org/show_bug.cgi?id=2024870); [Mozilla bug 2071520](https://bugzilla.mozilla.org/show_bug.cgi?id=2071520)). I did not map which statement belongs to which bug.
- HDR output: Chrome 129 added `toneMapping: {mode: 'extended'}` to canvas configuration ('standard' clamps to [0, 1]; the example uses `rgba16float`) ([What's New in WebGPU 129](https://developer.chrome.com/blog/new-in-webgpu-129)). Chrome 155–156 added `srgb-linear` and `display-p3-linear` canvas colour spaces with `rgba16float` ([155–156 post](https://developer.chrome.com/blog/new-in-webgpu-155-156)).

### Inferences
- For an engine that decodes with `pow(x, 2.2)` and avoids `-srgb` formats:
  - Video sampled from `texture_external` or copied into `rgba8unorm` is sRGB-encoded (transfer ≈ sRGB curve, not BT.709/BT.1886). Apply the same `pow(2.2)` as for canvases.
  - The browser has already handled BT.709/601 matrices and limited vs. full range. Do **not** add YUV or range math.
  - `pow(2.2)` vs. the exact sRGB EOTF differs slightly in the shadows; this error already exists for canvases.
- HDR video: expect SDR-white-anchored values, possibly above 1.0 in `texture_external`, clipped in 8-bit copies. If the engine has an HDR pipeline (rgba16float + `toneMapping:'extended'` or a `-linear` canvas), treat values above 1 as extended range.
- Do not rely on consistent HDR import across browsers in late 2026. For HDR in-scene video, consider WebCodecs `VideoFrame.colorSpace` (primaries, transfer, matrix, fullRange) to detect PQ/HLG and warn or tone-map yourself.
- Clamp after sampling before `pow()`: negative or above-1 values from wide-gamut conversion would otherwise produce NaN or blow-ups with `pow`.

### Gaps
- No source read on Safari's HDR import behaviour, or on what Chrome returns for HLG specifically.
- `VideoFrame.colorSpace` field semantics were not fetched.

---

## 12. Audio routing: MediaElementAudioSourceNode, captureStream, AudioDecoder → AudioWorklet, A/V sync with PannerNodes

### Takeaway
- Route `<video>` audio into the engine's Web Audio mixer with `createMediaElementSource(video)`. The source must be CORS-clean or the node outputs zeros.
- The element remains the clock, so video and audio stay synced inside the element. The extra delay is only the Web Audio graph's output latency, PannerNode included.
- For WebCodecs playback, `AudioDecoder` (Chrome; Firefox 130+; Safari 26+) feeding an AudioWorklet ring buffer lets the audio clock drive frame selection.

### Cited Findings
- Spec: a MediaElementAudioSourceNode "MUST output silence" if the fetch labelled the resource CORS-cross-origin (Web Audio API text, as quoted in [Mozilla bug 937718](https://bugzilla.mozilla.org/show_bug.cgi?id=937718)).
- Chrome logs "MediaElementAudioSource outputs zeroes due to CORS access restrictions" ([wavesurfer.js #2014](https://github.com/katspaugh/wavesurfer.js/issues/2014) [community]). Chromium added the behaviour with same- and cross-origin tests ([Chromium review 520433002](https://codereview.chromium.org/520433002/)).
- Firefox historically output silence even with valid CORS + `crossOrigin='anonymous'`; fixed in Firefox 37 (historical) ([Mozilla bug 937718](https://bugzilla.mozilla.org/show_bug.cgi?id=937718)).
- The spec does not define CORS behaviour for `captureStream()`, and there is no API to detect CORS restriction ([WebAudio/web-audio-api #2453](https://github.com/WebAudio/web-audio-api/issues/2453)).
- AudioDecoder: Firefox 130+ ([caniuse](https://caniuse.com/mdn-api_audiodecoder)); Safari full WebCodecs from 26.0 ([caniuse WebCodecs](https://caniuse.com/webcodecs)).

### Inferences
- Spatial in-scene video: `createMediaElementSource(video)` → per-video GainNode → PannerNode → engine mixer bus. Creating the node reroutes the element's audio away from default output, so the element's own `volume`/`muted` still apply upstream (background knowledge).
- One `MediaElementAudioSourceNode` per element, created once; it cannot be re-created for the same element (background knowledge).
- A/V sync: PannerNode (HRTF) adds little latency. The main offset is `AudioContext.outputLatency`/`baseLatency`, a few tens of ms on typical OS stacks (not measured here). For lip-sync-critical content, delay video presentation by `outputLatency`, or accept the offset.
- For WebCodecs: decode audio to AudioData, copy into a SharedArrayBuffer ring for an AudioWorklet, and use the worklet's played-sample count as the master clock. Choose video frames with `timestamp ≤ audioClock`. SharedArrayBuffer needs cross-origin isolation (COOP/COEP). That can be hard for an embedded iframe player, so a `postMessage` fallback may be needed (background knowledge; not re-verified).

### Gaps
- No measurements found of Web Audio output latency per OS or browser, or of PannerNode/HRTF latency.
- `captureStream()` support and CORS handling per browser were not researched.

---

## 13. Performance numbers: concurrency, memory per frame, decode cost, upload benchmarks

### Takeaway
Hard published numbers are scarce:
- Chromium caps WebMediaPlayers at 75/frame on desktop and 40 on mobile (2021 change).
- A 4K 8-bit YUV420 frame is about 12–16 MB. CPU copies of one 4K frame measured 6.6–17 ms (2021).
- Canvas→WebGL 4K uploads measured ~20 ms on an M2 Mac in Chrome.
- Safari video→WebGL uploads measured 36–72 ms (historical).

No benchmark compares importExternalTexture vs. copyExternalImageToTexture vs. texImage2D; Cleo will need its own micro-benchmarks.

### Cited Findings
- WebMediaPlayer cap: 75 per frame on desktop, 40 on mobile; over the cap, creation fails with "error creating media player" ([Chromium review thread, Apr 2021](https://groups.google.com/a/chromium.org/g/feature-media-reviews/c/ej_x3Ovqltw)).
- W3C media-production workshop (Paul Adenot, Mozilla, 2021): CPU copy of a 4K YUV420 SDR frame takes 6.6 ms (in cache) to 17 ms; a 4K frame is about 16 MB ([W3C talk](https://w3.org/2021/03/media-production-workshop/talks/paul-adenot-webcodecs-performance.html)).
- Chrome on M2: 4K Canvas2D → WebGL texture ~20 ms vs. ~0.35 ms native Metal ([Chromium graphics-dev](https://groups.google.com/a/chromium.org/g/graphics-dev/c/pjXEk2o4aZE) [forum]).
- Safari: ~72 ms per video-frame upload; iPad 4K source ~5 ms ImageBitmap + ~36 ms texSubImage2D ([WebKit 234920](https://bugs.webkit.org/show_bug.cgi?id=234920) / [WebKit 235043](https://bugs.webkit.org/show_bug.cgi?id=235043); historical, attribution between the two bugs unverified).
- Safari `copyExternalImageToTexture` round-trips pixels through the web process ([WebKit bug 258637](https://bugs.webkit.org/show_bug.cgi?id=258637)).
- Chrome 116 stops throttling offscreen video that is being imported ([WebGPU 116](https://developer.chrome.com/blog/new-in-webgpu-116)). Offscreen in-scene video therefore keeps decoding at full rate and costs power.

### Inferences
- Memory per decoded frame (my arithmetic):

  | Frame | Size |
  |---|---|
  | 1080p NV12 8-bit (1920×1080×1.5) | ≈ 3.1 MB |
  | 1080p RGBA8 copy | ≈ 8.3 MB |
  | 4K NV12 | ≈ 12.4 MB |
  | 4K P010 (10-bit) | ≈ 24.9 MB |
  | 4K RGBA8 | ≈ 33.2 MB |
  | 4K rgba16float | ≈ 66.4 MB |

  A decoder typically holds several frames in flight, and a mipmapped engine-owned copy adds about 33%.
- Cost ranking to validate with Cleo's own benchmarks: `importExternalTexture` (≈ free when zero-copy; sampling cost is a few extra texture reads plus a matrix per sample) < `copyExternalImageToTexture` (one GPU blit plus conversion in Chrome; a CPU round-trip in Safari) < WebGL `texImage2D` (a GPU blit in Chrome; software path for some formats).
- For many simultaneous in-scene videos, prefer one shared render-to-texture copy per video per new frame (gated by rVFC) over sampling `texture_external` in many materials. Each `texture_external` sample does per-plane fetches plus conversion.

### Gaps
- No published Chrome hardware-decoder session limits (per OS/GPU), Android MediaCodec limits, or CPU/GPU utilisation figures for 1080p/4K playback in browsers.
- No 2025–2026 benchmark of WebGPU video import paths in any browser.
