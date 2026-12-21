# Video probe

Phase 0 of the render targets, video and layers plan (`reports/Cleo render targets video and layers.md`). It measures
what one picture upload costs on each backend and answers the platform questions the plan left open. It needs no
engine, so it runs the same in every browser and in the desktop app.

```sh
cd tools/videoProbe && python -m http.server 8765 --bind 127.0.0.1
# open http://127.0.0.1:8765/ in each browser (and the desktop app), press Run, copy the JSON
```

Without a file it records a short VP9 clip from a canvas. That clip has no alpha (MediaRecorder drops it), so to
check whether a video's alpha survives the copy, pick an alpha WebM (VP9 alpha) or an HEVC-alpha file.

## Results

Chrome 159 (headless, the machine's GPU), Windows 11, Intel Arc 140T (xe-lpg), 18 December 2026. Milliseconds per
upload, averaged over 60. "CPU" is the call; "done" waits for the GPU (WebGPU `onSubmittedWorkDone`, WebGL2 a 1x1
`readPixels`).

| Upload | 1280x720 | 1920x1080 |
|---|---|---|
| WebGPU `copyExternalImageToTexture`, canvas | 0.02 CPU, 0.98 done | 0.01 CPU, 1.14 done |
| WebGL2 `texImage2D` + two `getError` (today's `Texture.uploadSource`), canvas | 0.45 CPU, 0.51 done | 0.28 CPU, 0.40 done |
| WebGL2 `texSubImage2D` into storage already there, canvas | 0.003 CPU, 0.06 done | 0.003 CPU, 0.10 done |
| WebGPU copy, video | 0.16 CPU, 1.09 done | |
| WebGL2 `texImage2D`, video | 0.51 CPU, 0.52 done | |
| WebGL2 `texSubImage2D`, video | 0.008 CPU, 0.12 done | |
| `createImageBitmap(video)` (Firefox's detour) then the WebGPU copy | 0.08, then 0.76 done | |
| WebGPU `importExternalTexture`, video | 0.005 CPU | |

- `requestVideoFrameCallback` keeps firing (23-26 frames a second for a 30 fps clip) for a video not in the page, with
  `display: none`, or clipped off screen: an off-screen `<video>` can drive the upload gate.
- Decoding: H.264, HEVC, VP9 and AV1 at 1080p30 all report supported, smooth and power-efficient. `canPlayType`
  answers `maybe` for HLS (native HLS is there) and `probably` for VP9-alpha WebM.
- Alpha through the copy: kept. A VP9-alpha WebM made with ffmpeg (`yuva420p`, left half alpha 255, right half 64)
  read back 255 and 64 after `copyExternalImageToTexture` into `rgba8unorm` with `premultipliedAlpha: false`, its
  colour unpremultiplied (255, 0, 0), and the same through a 2D canvas (Chrome 159, 2026-12-18).

Read: on WebGL2, re-specifying storage every upload (`texImage2D`, plus its `getError` round trips) costs 4-8 times
what `texSubImage2D` into the same storage does; the Phase 2 upload path should take the latter for same-size frames.
On this GPU a WebGPU copy of a 720p picture takes about a millisecond to complete, more than WebGL2's sub-image
upload; one upload per new frame, not per draw, is the rule either way.
