import ReactDOM from 'react-dom/client';
import { featureFactory, type Scene } from 'cleo';
import UILayer from '../features/gameUi/UILayer';

// The application's UI layer (its UI nodes, drawn as DOM over the canvas), a part of the published player of its own
// (vite.player.config.ts `ui-host`): React and the UI layer ship only with an application built with the UI feature.
// boot.tsx imports it on demand.

/** Render the UI layer into a layer of its own inside `root` (#ui-root). `getScene` follows App.loadScene. */
export function mountUILayer(root: HTMLElement, getScene: () => Scene | null): void {
  const host = document.createElement('div');
  host.style.position = 'absolute';
  host.style.inset = '0';
  root.appendChild(host);
  ReactDOM.createRoot(host).render(<UILayer getScene={getScene} interactive />);
  watchSafeArea(root);
  // A device that asks for less motion gets UI animations that land at once (an application's settings may change it).
  const reduce = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
  if (reduce?.matches) featureFactory<(on: boolean) => void>('uiReducedMotion')?.(true);
}

/**
 * The device's safe area (a notch, a home bar, rounded corners), read from the browser's `env(safe-area-inset-*)` on a
 * probe element and reported to the engine, where a Canvas with Inside safe area lays out within it. Read again when
 * the page resizes or turns.
 */
function watchSafeArea(root: HTMLElement): void {
  const report = featureFactory<(l: number, t: number, r: number, b: number) => void>('uiSafeArea');
  if (!report) return;
  const probe = document.createElement('div');
  probe.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none;inset:0;'
    + 'padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px)';
  root.appendChild(probe);
  const read = () => {
    const s = getComputedStyle(probe);
    report(parseFloat(s.paddingLeft) || 0, parseFloat(s.paddingTop) || 0, parseFloat(s.paddingRight) || 0, parseFloat(s.paddingBottom) || 0);
  };
  read();
  new ResizeObserver(read).observe(root);
  window.addEventListener('orientationchange', read);
}
