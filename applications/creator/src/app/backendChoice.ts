import { webgpuAvailableInBrowser, type BackendKind } from 'cleo';
import { readBackendPreference, writeBackendPreference } from '@cleo/app-kit/renderer/backendPreference';
import { useCreatorEngine } from './CreatorEngine';

/**
 * The graphics API the Creator renders with (View ▸ WebGL 2 / WebGPU, Settings ▸ Graphics). It is fixed when the
 * engine builds its device, so switching stores the preference and reloads. Every workspace keeps its document in
 * localStorage, so nothing is lost across the reload.
 */
export function useBackendChoice() {
  const { instance, error, hasCompute } = useCreatorEngine();
  const preference = readBackendPreference();
  const renderer = instance?.renderer as { backend?: BackendKind; backendFallbackReason?: string | null } | undefined;
  const fallback = renderer?.backendFallbackReason ?? null;
  const gpuReason = webgpuAvailableInBrowser() ? null : 'This browser does not expose navigator.gpu.';
  const choose = (b: BackendKind) => {
    if (b === preference) return;
    writeBackendPreference(b);
    location.reload();
  };
  // What is running: the backend, compute, and a WebGPU request that fell back.
  const status = error ? 'Engine failed'
    : instance ? `${renderer?.backend ?? ''}${hasCompute ? ' · compute' : ''}${fallback && preference === 'webgpu' ? ' (WebGPU fell back)' : ''}`
    : 'Starting engine…';
  return { preference, gpuReason, fallback, choose, status };
}
