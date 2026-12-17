// The engine suites (tests/*.test.ts) that `npm run test:fast` leaves out: the ones a change rarely needs on every
// save. Everything else is fast feedback: unit, contract and component tests that finish in a few seconds a file.
// `npm run test:engine` and CI still run them all, with the physics suites again on Rapier and Jolt.
//
// Measured on 2026-12-17 (tools/testInventory.mjs, six workers): the engine and backend run took 715 s of worker
// time, and these files 440 s of it.

/** Real processes, temporary folders, packed example data and the desktop app's file handling. */
export const INTEGRATION_SUITES = [
    'projectSdk', 'projectFolder', 'exampleData', 'exampleFolderTools', 'examplesRelease', 'companionRelease',
    'controlPipe', 'desktopDataLocation', 'desktopDebugPort', 'desktopDevHost', 'desktopDialogFolders',
    'desktopDxcompiler', 'desktopGameProtocol', 'desktopGameSaves', 'desktopSourceTokens',
];

/** Long simulations: convergence, stability and physical plausibility over many steps. */
export const NUMERICAL_SUITES = [
    'vehiclePresets', 'vehicleJointed', 'vehicleNodes', 'waterBake', 'waterLocalFlow', 'waterWaves', 'waterShapes',
    'characterSlopeHold', 'characterCrouch', 'characterLightBodies', 'characterJump', 'reactions', 'reactionHold',
    'poweredRagdoll', 'jointNodes', 'litParticles', 'splatEngine', 'eventStress',
];

/** The class of an engine test file, by its base name: integration, numerical, or fast. */
export function suiteClass(file) {
    const name = file.replace(/\\/g, '/').split('/').pop().replace(/\.test\.ts$/, '');
    if (INTEGRATION_SUITES.includes(name)) return 'integration';
    if (NUMERICAL_SUITES.includes(name)) return 'numerical';
    return 'fast';
}

/** Globs for vitest's `exclude`: the suites `test:fast` skips. */
export const SLOW_SUITE_GLOBS = [...INTEGRATION_SUITES, ...NUMERICAL_SUITES].map(n => `tests/${n}.test.ts`);
