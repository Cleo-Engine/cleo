// The Phase 0 video probe (index.html): no engine, only the platform, so it runs the same in every browser and in the
// desktop app. It answers what the plan borrowed from elsewhere or left open:
//  - what one picture upload costs: WebGPU copyExternalImageToTexture, WebGL2 texImage2D (what Texture.uploadSource
//    does today) against texSubImage2D into storage already there, and the ImageBitmap detour Firefox needs for video;
//  - whether a video's alpha survives the copy into a texture;
//  - whether requestVideoFrameCallback fires for a video that is not on screen;
//  - which codecs decode (and whether power-efficiently), and whether HLS plays natively.
// Results go to the table and as JSON to copy into the report's Phase 0 notes.

const rows = document.querySelector('#results tbody');
const out = {};
const show = (name, value) => {
    out[name] = value;
    const tr = document.createElement('tr');
    tr.innerHTML = `<td>${name}</td><td>${typeof value === 'string' ? value : JSON.stringify(value)}</td>`;
    rows.appendChild(tr);
    document.querySelector('#json').textContent = JSON.stringify(out, null, 2);
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const round = v => Math.round(v * 1000) / 1000;

/** A canvas of `w` x `h` with something drawn, a transparent hole in its top-left quarter. */
function testCanvas(w, h, frame = 0) {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    paint(c, frame);
    return c;
}
function paint(c, frame) {
    const g = c.getContext('2d');
    g.clearRect(0, 0, c.width, c.height);
    g.fillStyle = `hsl(${(frame * 7) % 360} 70% 50%)`;
    g.fillRect(0, 0, c.width, c.height);
    g.clearRect(0, 0, c.width / 4, c.height / 4);   // alpha 0 here
    g.fillStyle = '#fff';
    g.fillRect((frame * 13) % c.width, c.height / 2, 40, 40);
}

async function environment() {
    show('userAgent', navigator.userAgent);
    let webgpu = 'none';
    if (navigator.gpu) {
        const adapter = await navigator.gpu.requestAdapter().catch(() => null);
        if (adapter) {
            const info = adapter.info ?? (adapter.requestAdapterInfo ? await adapter.requestAdapterInfo() : {});
            webgpu = `${info.vendor ?? '?'} ${info.architecture ?? ''} ${info.device ?? ''} ${info.description ?? ''}`.trim();
        }
    }
    show('webgpu adapter', webgpu);
    const gl = document.createElement('canvas').getContext('webgl2');
    const dbg = gl?.getExtension('WEBGL_debug_renderer_info');
    show('webgl2 renderer', gl ? (dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)) : 'none');
}

async function codecs() {
    const configs = {
        'H.264 1080p30': 'video/mp4; codecs="avc1.640028"',
        'HEVC 1080p30': 'video/mp4; codecs="hvc1.1.6.L120.90"',
        'VP9 1080p30': 'video/webm; codecs="vp09.00.40.08"',
        'AV1 1080p30': 'video/mp4; codecs="av01.0.08M.08"',
    };
    const result = {};
    for (const [name, contentType] of Object.entries(configs)) {
        let info = null;
        try {
            info = await navigator.mediaCapabilities.decodingInfo({
                type: 'file', video: { contentType, width: 1920, height: 1080, bitrate: 8_000_000, framerate: 30 },
            });
        } catch { /* not supported */ }
        result[name] = info ? `${info.supported ? 'yes' : 'no'}${info.powerEfficient ? ', power-efficient' : ''}${info.smooth ? ', smooth' : ''}` : 'unknown';
    }
    show('decode (MediaCapabilities)', result);
    const v = document.createElement('video');
    show('native HLS (canPlayType)', v.canPlayType('application/vnd.apple.mpegurl') || 'no');
    show('MSE', typeof MediaSource !== 'undefined' ? `yes${MediaSource.isTypeSupported('video/mp4; codecs="avc1.640028"') ? ', H.264' : ''}` : (typeof ManagedMediaSource !== 'undefined' ? 'ManagedMediaSource only' : 'no'));
    show('VP9 alpha WebM (canPlayType)', v.canPlayType('video/webm; codecs="vp09.00.10.08"') || 'no');
}

/** A short clip recorded from an animated canvas with a transparent hole, or the file the user picked. */
async function testVideo() {
    const file = document.querySelector('#file').files?.[0];
    if (file) return { url: URL.createObjectURL(file), source: `file ${file.name} (${file.type || 'unknown type'})` };
    const c = testCanvas(1280, 720);
    if (!c.captureStream || typeof MediaRecorder === 'undefined') return null;
    // On the page while it records: a detached canvas may hand the stream no frames.
    c.style.cssText = 'position:fixed;left:0;top:0;width:64px;opacity:0.01';
    document.body.appendChild(c);
    const types = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4'];
    const mimeType = types.find(t => MediaRecorder.isTypeSupported(t));
    if (!mimeType) return null;
    const stream = c.captureStream(30);
    const rec = new MediaRecorder(stream, { mimeType });
    const chunks = [];
    rec.ondataavailable = e => chunks.push(e.data);
    const done = new Promise(r => { rec.onstop = r; });
    rec.start(100);
    for (let f = 0; f < 45; f++) { paint(c, f); await sleep(33); }
    rec.stop();
    await done;
    c.remove();
    const blob = new Blob(chunks, { type: mimeType });
    return { url: URL.createObjectURL(blob), source: `recorded ${mimeType}, ${blob.size} bytes` };
}

async function loadVideo(url, attach) {
    const v = document.createElement('video');
    v.muted = true; v.loop = true; v.playsInline = true; v.src = url;
    if (attach) { attach(v); document.body.appendChild(v); }
    await new Promise((res, rej) => {
        v.onloadeddata = res;
        v.onerror = () => rej(new Error(`video failed to load (${v.error?.code ?? '?'}: ${v.error?.message ?? ''})`));
    });
    await v.play().catch(() => {});
    return v;
}

/** How many video frames requestVideoFrameCallback reports in `ms`, for a video placed as `attach` says. */
async function framesReported(url, attach, ms = 1000) {
    if (!('requestVideoFrameCallback' in HTMLVideoElement.prototype)) return 'no requestVideoFrameCallback';
    const v = await loadVideo(url, attach);
    let n = 0;
    const tick = () => { n++; v.requestVideoFrameCallback(tick); };
    v.requestVideoFrameCallback(tick);
    await sleep(ms);
    v.pause(); v.remove();
    return n;
}

async function rvfc(url) {
    show('rVFC frames/s, on screen', await framesReported(url, v => { v.style.cssText = 'width:160px'; }));
    show('rVFC frames/s, not in the page', await framesReported(url, null));
    show('rVFC frames/s, display:none', await framesReported(url, v => { v.style.display = 'none'; }));
    show('rVFC frames/s, off screen (clipped)', await framesReported(url, v => { v.style.cssText = 'position:fixed;left:0;top:0;width:160px;clip-path:inset(100%)'; }));
}

async function webgpuDevice() {
    if (!navigator.gpu) return null;
    const adapter = await navigator.gpu.requestAdapter().catch(() => null);
    return adapter ? adapter.requestDevice() : null;
}

/** Copy `source` into an rgba8unorm texture and read back the alpha of its top-left pixel (0 where the hole is). */
async function webgpuAlpha(device, source, w, h) {
    const tex = device.createTexture({ size: [w, h], format: 'rgba8unorm',
        usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC | GPUTextureUsage.TEXTURE_BINDING });
    device.queue.copyExternalImageToTexture({ source }, { texture: tex, premultipliedAlpha: false }, [w, h]);
    const buf = device.createBuffer({ size: 256, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    const enc = device.createCommandEncoder();
    enc.copyTextureToBuffer({ texture: tex, origin: [4, 4] }, { buffer: buf, bytesPerRow: 256 }, [1, 1]);
    device.queue.submit([enc.finish()]);
    await buf.mapAsync(GPUMapMode.READ);
    const a = new Uint8Array(buf.getMappedRange())[3];
    buf.unmap(); buf.destroy(); tex.destroy();
    return a;
}

/** The average milliseconds of `n` WebGPU copies of `source` (CPU for the calls, and until the GPU is done). */
async function webgpuUpload(device, source, w, h, n = 60) {
    const tex = device.createTexture({ size: [w, h], format: 'rgba8unorm',
        usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
    device.queue.copyExternalImageToTexture({ source }, { texture: tex, flipY: true }, [w, h]);
    await device.queue.onSubmittedWorkDone();
    const t0 = performance.now();
    for (let i = 0; i < n; i++) device.queue.copyExternalImageToTexture({ source }, { texture: tex, flipY: true }, [w, h]);
    const cpu = performance.now() - t0;
    await device.queue.onSubmittedWorkDone();
    const all = performance.now() - t0;
    tex.destroy();
    return { cpuMs: round(cpu / n), untilDoneMs: round(all / n) };
}

/** The same for WebGL2: texImage2D every time (today's path), then texSubImage2D into the storage already there. */
function webglUpload(source, w, h, n = 60) {
    const c = document.createElement('canvas');
    c.width = 4; c.height = 4;
    const gl = c.getContext('webgl2');
    if (!gl) return 'no WebGL2';
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    const px = new Uint8Array(4);
    const sync = () => { gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); };
    const fb = gl.createFramebuffer();
    const time = (upload) => {
        upload(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
        sync();
        const t0 = performance.now();
        for (let i = 0; i < n; i++) upload();
        const cpu = performance.now() - t0;
        sync();
        return { cpuMs: round(cpu / n), untilDoneMs: round((performance.now() - t0) / n) };
    };
    const full = time(() => { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, source); gl.getError(); gl.getError(); });
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    const sub = time(() => gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, source));
    // Alpha of the top-left pixel as uploaded (the hole is there; UNPACK_FLIP_Y puts the source's top row last).
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.readPixels(4, 4, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return { 'texImage2D (today)': full, 'texSubImage2D': sub, alphaTopLeft: px[3] };
}

async function uploads(video) {
    const device = await webgpuDevice();
    for (const [w, h] of [[1280, 720], [1920, 1080]]) {
        const canvas = testCanvas(w, h);
        if (device) show(`WebGPU copy, canvas ${w}x${h}`, await webgpuUpload(device, canvas, w, h).catch(e => String(e)));
        show(`WebGL2 upload, canvas ${w}x${h}`, webglUpload(canvas, w, h));
    }
    if (!video) return;
    const { videoWidth: w, videoHeight: h } = video;
    if (device) {
        show(`WebGPU copy, video ${w}x${h}`, await webgpuUpload(device, video, w, h).catch(e => `rejected: ${e.message ?? e}`));
        show('WebGPU copy keeps the video\'s alpha (alpha of a transparent pixel, 0 = kept)',
             await webgpuAlpha(device, video, w, h).catch(e => `rejected: ${e.message ?? e}`));
        // Firefox refuses a <video> here (bug 1922098): the detour through an ImageBitmap each frame.
        const t0 = performance.now();
        let bitmap = null;
        for (let i = 0; i < 20; i++) { bitmap?.close(); bitmap = await createImageBitmap(video); }
        const bitmapMs = (performance.now() - t0) / 20;
        show(`createImageBitmap(video) ${w}x${h}`, { ms: round(bitmapMs) });
        show(`WebGPU copy, ImageBitmap ${w}x${h}`, await webgpuUpload(device, bitmap, w, h).catch(e => String(e)));
        bitmap?.close();
        if (device.importExternalTexture) {
            const t1 = performance.now();
            for (let i = 0; i < 60; i++) device.importExternalTexture({ source: video });
            show(`WebGPU importExternalTexture ${w}x${h}`, { cpuMs: round((performance.now() - t1) / 60) });
        }
    }
    show(`WebGL2 upload, video ${w}x${h}`, webglUpload(video, w, h));
}

document.querySelector('#run').addEventListener('click', async () => {
    rows.innerHTML = '';
    for (const k of Object.keys(out)) delete out[k];
    try {
        await environment();
        await codecs();
        const clip = await testVideo();
        show('test video', clip ? clip.source : 'none: no MediaRecorder and no file');
        if (clip) {
            await rvfc(clip.url);
            const video = await loadVideo(clip.url, v => { v.style.cssText = 'width:160px'; });
            await uploads(video);
            video.pause(); video.remove();
        } else {
            await uploads(null);
        }
        show('done', new Date().toISOString());
    } catch (e) {
        show('error', String(e?.stack ?? e));
    }
});
