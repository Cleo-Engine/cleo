import { defineConfig, mergeConfig } from 'vitest/config';
import engineConfig from '../../vite.config';
import { appKitAlias } from './vite.preset';

// The app-kit's own suite: the pure stores and math under the shared chrome (dialogs, toasts, gizmo
// picking and dragging, curve graphs). Same arrangement as Studio's -- node environment, engine
// aliased to source through the shared engine config -- and the same rule: nothing that needs a DOM.
export default mergeConfig(engineConfig, defineConfig({
    resolve: { alias: appKitAlias },
    test: {
        include: ['tests/**/*.test.ts'],
        environment: 'node',
        coverage: {
            provider: 'istanbul',
            reporter: ['text', 'text-summary', 'json-summary', 'lcov'],
            // An explicit allowlist and a ratchet, as in Studio and engine configs. These came over
            // with their tests from Studio's list.
            include: [
                'src/feedback/dialogStore.ts',
                'src/feedback/jobCard.ts',
                'src/feedback/loadQueue.ts',
                'src/feedback/pixelBuild.ts',
                'src/feedback/progressStore.ts',
                'src/feedback/toastStore.ts',
                'src/engine/cursorZoom.ts',
                'src/engine/scaleBarMath.ts',
                'src/gizmo/gizmoDrag.ts',
                'src/gizmo/gizmoHandles.ts',
                'src/gizmo/gizmoPick.ts',
                'src/gizmo/gizmoMath.ts',
                'src/layout/dockDrops.ts',
                'src/layout/optionsDockModel.ts',
                'src/timeline/timelineMath.ts',
            ],
            thresholds: { statements: 90, functions: 90, lines: 90, branches: 78, perFile: false },
        },
    },
}));
