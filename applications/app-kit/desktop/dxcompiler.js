// dxcompiler.dll beside a packaged Windows app's exe: DirectX's DXC shader compiler, which Chromium's WebGPU (Dawn)
// compiles shaders with on D3D12 when it can load it.
//
// Without it Dawn falls back to FXC: measured on the Valley (2026-12-01), 154 s of shader compiles on a cold start
// against 11 s with DXC, and FXC's results for the big lit shaders (water, GI radiance, volumetric fog) were never
// served from the cache, so every launch paid ~85 s again; with DXC a second launch compiled nothing. Electron 45's
// runtime ships the DLL (Electron 31's did not). Each Windows build checks it is there after packaging (Studio's
// afterPack.js, an application's installer in main.js) and copies it in from a known Electron folder if it is not.

const fs = require('fs');
const path = require('path');

const DXCOMPILER = 'dxcompiler.dll';

/**
 * Make sure `appOutDir` (a packaged app's folder) holds dxcompiler.dll: 'present' when it does, 'copied' when it was
 * copied from the first of `sources` (folders) that has it, 'missing' when none does.
 */
function ensureDxcompiler(appOutDir, sources) {
  const target = path.join(appOutDir, DXCOMPILER);
  if (fs.existsSync(target)) return 'present';
  for (const dir of sources || []) {
    if (!dir) continue;
    const from = path.join(dir, DXCOMPILER);
    if (!fs.existsSync(from)) continue;
    fs.copyFileSync(from, target);
    return 'copied';
  }
  return 'missing';
}

module.exports = { ensureDxcompiler, DXCOMPILER };
