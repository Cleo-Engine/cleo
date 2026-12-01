// electron-builder's afterPack hook for Studio itself (package.json build.afterPack). Not packaged: it runs at build
// time only, from this folder.
//
// Windows: the packaged app must hold dxcompiler.dll beside Cleo Studio.exe, or its WebGPU compiles every shader with
// FXC (dxcompiler.js says why that matters). Electron's runtime ships it; if a build ever lacks it, it is copied in
// from the Electron this folder installed, and a build that still has none fails rather than ship without it.

const path = require('path');
const { ensureDxcompiler } = require('./dxcompiler');

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'win32') return;
  const electronDist = path.join(__dirname, 'node_modules', 'electron', 'dist');
  const result = ensureDxcompiler(context.appOutDir, [electronDist]);
  console.log(`  • dxcompiler.dll  ${result}  ${context.appOutDir}`);
  if (result === 'missing')
    throw new Error(`dxcompiler.dll is in neither the packaged app (${context.appOutDir}) nor ${electronDist}: `
      + 'WebGPU would compile every shader with FXC. Install the desktop shell (npm install) and download Electron.');
};
